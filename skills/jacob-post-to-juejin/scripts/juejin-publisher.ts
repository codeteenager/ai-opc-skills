import path from "node:path";
import type { Locator, Page } from "./agent-browser.js";
import { createContext } from "./auth.js";
import { inspectImages, rewriteImages, replaceImageDestination } from "./images.js";
import { confirmDraft, clickSaveDraft, waitForEditor } from "./draft.js";
import { ensureAuthenticated, saveVerifiedState, stateOutputPath, fileFingerprint, emitQr, emitLoginProgress, watchLoginSignals } from "./login.js";
import { extractArticleIdFromUrl, CREATOR_HOME_URL, JUEJIN_EDITOR_URL, metadataWarnings } from "./common.js";
import { uploadedImageUri, isImageUploadUrl } from "./evidence.js";
import type { ArticleInput, AuthFileRef, PostMode, PublishResult } from "./types.js";
interface PublishOptions {
  authFile?: AuthFileRef; article: ArticleInput; timeoutMs: number; headless: boolean; mode: PostMode;
  loginTimeoutMs?: number; qrOutputPath?: string;
}

async function firstVisible(locators: Locator[]): Promise<Locator | null> {
  for (const locator of locators) {
    if (await locator.count() > 0 && await locator.first().isVisible()) return locator.first();
  }
  return null;
}

export async function fillTitle(page: Page, title: string): Promise<void> {
  const locator = await firstVisible([
    page.getByPlaceholder(/标题/),
    page.locator('input[placeholder*="标题"]'),
    page.locator('textarea[placeholder*="标题"]'),
  ]);
  if (!locator) throw new Error("未定位到掘金标题输入框");
  await locator.evaluate(e => e.setAttribute("data-jacob-article-title", "true"));
  await locator.fill(title);
  if (await locator.evaluate(e => (e as HTMLInputElement).value) !== title) throw new Error("标题填写后核对失败，停止操作");
}

export async function fillBody(page: Page, content: string): Promise<void> {
  const mirror = page.locator(".CodeMirror").first();
  if (await mirror.count() > 0 && await mirror.isVisible()) {
    // Never fall back to appending text after a partially successful setValue.
    await mirror.evaluate((element, value) => {
      const host = element as HTMLElement & { CodeMirror?: { setValue: (text: string) => void; getValue: () => string } };
      const editor = host.CodeMirror;
      if (!editor?.setValue || !editor.getValue) throw new Error("CodeMirror 未就绪或不支持正文核对");
      const normalized = (text: string) => text.replace(/\r\n?/g, "\n");
      if (normalized(editor.getValue()) !== normalized(value)) editor.setValue(value);
      if (normalized(editor.getValue()) !== normalized(value)) throw new Error("CodeMirror 正文写入后核对失败");
    }, content);
    return;
  }
  const locator = await firstVisible([
    page.locator('textarea[data-testid="markdown-editor"]'),
    page.locator("textarea:not([data-jacob-article-title]):not([placeholder*='标题'])"),
  ]);
  if (!locator) throw new Error("未定位到可核对的 Markdown 正文编辑器，停止操作");
  await locator.fill(content);
  if (await locator.evaluate(e => (e as HTMLTextAreaElement).value) !== content) throw new Error("正文填写后核对失败，停止操作");
}

export async function uploadImagesInMarkdown(page: Page, markdown: string, baseDir: string, timeoutMs: number) {
  const images = inspectImages(markdown, baseDir);
  const warnings = images.filter(image => image.warning).map(image => `${image.url}: ${image.warning}`);
  const matches = images.filter(image => image.kind === "local" && !image.warning);
  const replacements: Array<{ range: Array<number | undefined>; value: string }> = [];
  const uploaded = new Map<string, string>();
  if (!matches.length) return { markdown, warnings };
  // Do not guess which input is the body uploader when multiple candidates exist.
  const candidates = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'))
    .map((element, index) => ({ element, index }))
    .filter(({ element }) => !element.disabled && (!element.accept || /image|\.png|\.jpe?g|\.webp/i.test(element.accept))
      && !/封面|cover/i.test([element.getAttribute("aria-label"), element.name, element.id].join(" ")))
    .map(({ index }) => index));
  if (candidates.length !== 1) {
    warnings.push("正文图片上传控件缺失或不唯一，未猜测上传目标；本地图片链接需手动处理。");
    return { markdown, warnings };
  }
  const input = page.locator('input[type="file"]').nth(candidates[0]);
  for (const image of matches) {
    const file = image.localPath!;
    let remote = uploaded.get(file);
    if (!remote) {
      const controller = new AbortController();
      try {
        // One outstanding upload at a time. An ambiguous result stops ALL remaining uploads.
        const baseline = await page.responseBaseline();
        const responsePromise = page.waitForResponse(async response =>
          !!uploadedImageUri(response.url(), response.status(), await response.json().catch(() => null)),
        { timeout: Math.min(timeoutMs, 15000), baseline, signal: controller.signal,
          filter: response => response.request().method() === "POST" && isImageUploadUrl(response.url()) });
        // Ensure a rejected wait cannot escape if the upload command itself fails.
        const pending = responsePromise.then(response => ({ response }), error => ({ error }));
        await input.setInputFiles(file);
        const result = await pending;
        if (!("response" in result)) throw new Error("图片上传响应未确认");
        const uri = uploadedImageUri(result.response.url(), result.response.status(), await result.response.json());
        if (!uri) throw new Error("图片上传返回了无效的结果");
        remote = `https://p3-juejin.byteimg.com/${uri}~tplv-k3u1n-jj-mark:0:0:0:0:q75.image`;
        uploaded.set(file, remote);
      } catch {
        warnings.push(`图片上传未确认：${path.basename(file)}；已停止后续上传，避免迟到响应错配，不自动重试。`);
        break;
      } finally { controller.abort(); }
    }
    const original = markdown.slice(image.sourceRange[0], image.sourceRange[1]);
    // Change only the destination of inline images; keep their alt text and title intact.
    const value = image.reference
      ? `![${(image.alt || "").replace(/[\\[\]]/g, "\\$&")}](${remote}${image.title ? ` "${image.title.replace(/["\\]/g, "\\$&")}"` : ""})`
      : replaceImageDestination(original, remote);
    if (value === original) throw new Error("图片 AST 节点替换失败，停止操作");
    replacements.push({ range: image.sourceRange, value });
  }
  return { markdown: rewriteImages(markdown, replacements), warnings };
}

export async function postArticle(options: PublishOptions): Promise<PublishResult> {
  const stateOutput = stateOutputPath(options.authFile);
  const expectedState = fileFingerprint(stateOutput);
  const { browser, context } = await createContext(options.authFile, options.headless);
  const unwatch = watchLoginSignals(browser);
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(options.timeoutMs);
    await page.goto(CREATOR_HOME_URL, { waitUntil: "domcontentloaded", timeout: options.timeoutMs });
    const login = await ensureAuthenticated(page, {
      timeoutMs: options.timeoutMs, loginTimeoutMs: options.loginTimeoutMs,
      qrOutputPath: options.qrOutputPath, onQr: emitQr, onProgress: emitLoginProgress,
    });
    if (login.loginPerformed) await saveVerifiedState(context, login.userId, stateOutput, expectedState, options.timeoutMs);
    await page.goto(JUEJIN_EDITOR_URL, { waitUntil: "domcontentloaded", timeout: options.timeoutMs });
    const editorLocation = new URL(page.url());
    if (editorLocation.protocol !== "https:" || editorLocation.hostname !== "juejin.cn"
      || !/^\/editor\/drafts\/(?:new|[1-9]\d*)$/.test(editorLocation.pathname)) {
      throw new Error("编辑器重定向到非预期页面，未填写或上传文章");
    }
    await waitForEditor(page, options.timeoutMs);
    // Observe before title/image/body changes, not just before the optional save click.
    const baseline = await page.responseBaseline().catch(() => undefined);
    await fillTitle(page, options.article.title);
    const { markdown, warnings } = await uploadImagesInMarkdown(page, options.article.content,
      path.dirname(options.article.filePath), options.timeoutMs);
    await fillBody(page, markdown);
    if (!baseline) warnings.push("保存响应捕获不可用，将以独立 session 的草稿读回核验为准。");
    warnings.push(...metadataWarnings(options.article));
    try { await clickSaveDraft(page); }
    catch { warnings.push("保存按钮操作结果不明确，未重复点击，将读回同一草稿核验。"); }
    const confirmed = await confirmDraft(page, context, login.userId, { title: options.article.title, body: markdown },
      baseline, options.timeoutMs);
    const v = confirmed.verification;
    const success = v.checkedInFreshSession && v.titleMatches && v.bodyMatches && !confirmed.message;
    if (!success) warnings.push("草稿保存未确认；先检查草稿箱，不自动重新提交。");
    if (v.localImageCount) warnings.push(`读回正文仍有 ${v.localImageCount} 个本地图片链接，需手动处理。`);
    return {
      mode: "draft", success, title: options.article.title,
      articleUrl: confirmed.editorUrl, editorUrl: confirmed.editorUrl || page.url(),
      articleId: confirmed.editorUrl ? extractArticleIdFromUrl(confirmed.editorUrl) : undefined,
      appliedTags: [], verification: v,
      message: success ? "草稿已在新无头 session 中读回核验，标题和正文一致（未正式发布）" : confirmed.message,
      warnings: warnings.length ? warnings : undefined,
    };
  } finally {
    unwatch();
    await browser.close().catch(() => undefined);
  }
}
