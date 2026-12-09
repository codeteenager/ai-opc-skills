import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "playwright";
import { createContext } from "./auth.js";
import { extractArticleIdFromUrl, JUEJIN_EDITOR_URL } from "./common.js";
import { isDraftSaveResponse } from "./evidence.js";
import type { ArticleInput, AuthFileRef, PostMode, PublishResult } from "./types.js";
interface PublishOptions {
  authFile: AuthFileRef; article: ArticleInput; timeoutMs: number; headless: boolean; mode: PostMode;
}

async function firstVisible(locators: Locator[]): Promise<Locator | null> {
  for (const locator of locators) {
    if (await locator.count() > 0 && await locator.first().isVisible().catch(() => false)) {
      return locator.first();
    }
  }
  return null;
}

async function fillTitle(page: Page, title: string): Promise<void> {
  const locator = await firstVisible([
    page.getByPlaceholder(/标题/),
    page.locator('input[placeholder*="标题"]'),
    page.locator('textarea[placeholder*="标题"]'),
    page.locator('[contenteditable="true"]').filter({ hasText: /^$/ }).first(),
  ]);
  if (!locator) throw new Error("Unable to locate title input in Juejin editor");
  await locator.click();
  await locator.fill("").catch(() => undefined);
  await locator.press("ControlOrMeta+A").catch(() => undefined);
  await locator.type(title, { delay: 10 });
}

async function fillBody(page: Page, content: string): Promise<void> {
  const codeMirror = page.locator(".CodeMirror").first();
  if (await codeMirror.count() > 0 && await codeMirror.isVisible().catch(() => false)) {
    const applied = await codeMirror.evaluate((element, nextContent) => {
      const host = element as HTMLElement & {
        CodeMirror?: {
          setValue: (value: string) => void;
          focus: () => void;
        };
      };
      if (!host.CodeMirror) return false;
      host.CodeMirror.setValue(String(nextContent));
      host.CodeMirror.focus();
      return true;
    }, content).catch(() => false);

    if (applied) {
      return;
    }

    await codeMirror.click().catch(() => undefined);
    const mirrorTextarea = page.locator(".CodeMirror textarea").first();
    if (await mirrorTextarea.count() > 0) {
      await mirrorTextarea.click().catch(() => undefined);
      await page.keyboard.press("ControlOrMeta+A").catch(() => undefined);
      await page.keyboard.insertText(content);
      return;
    }
  }

  const locator = await firstVisible([
    page.locator('textarea[data-testid="markdown-editor"]'),
    page.locator("textarea").filter({ hasNotText: /标题/ }).first(),
    page.locator('.ProseMirror[contenteditable="true"]'),
    page.locator('[contenteditable="true"]').nth(1),
  ]);
  if (!locator) throw new Error("Unable to locate article body editor in Juejin editor");

  try {
    await locator.fill(content);
    return;
  } catch {
    await locator.click();
    await locator.press("ControlOrMeta+A").catch(() => undefined);
    await page.keyboard.insertText(content);
  }
}

async function chooseSuggestion(page: Page, input: Locator, value: string, timeoutMs: number): Promise<boolean> {
  await input.click();
  await input.fill("").catch(() => undefined);
  await input.type(value, { delay: 20 });
  const suggestion = page.getByText(value, { exact: false }).first();
  if (await suggestion.isVisible({ timeout: Math.min(timeoutMs, 3_000) }).catch(() => false)) {
    await suggestion.click().catch(() => undefined);
    return true;
  }
  await page.keyboard.press("Enter").catch(() => undefined);
  return true;
}

async function applyTags(page: Page, tags: string[], timeoutMs: number): Promise<string[]> {
  if (tags.length === 0) return [];
  const indexedInput = page.locator("input.byte-select__input").first();
  if (await indexedInput.count() > 0 && await indexedInput.isVisible().catch(() => false)) {
    const applied: string[] = [];
    for (const tag of tags.slice(0, 5)) {
      if (await chooseSuggestion(page, indexedInput, tag, timeoutMs)) {
        applied.push(tag);
      }
    }
    if (applied.length > 0) return applied;
  }

  const trigger = await firstVisible([
    page.getByText(/标签/),
    page.getByRole("button", { name: /标签/ }),
    page.locator('input[placeholder*="标签"]'),
  ]);
  if (!trigger) return [];

  const applied: string[] = [];
  if ((await trigger.evaluate((element) => element.tagName)).toLowerCase() !== "input") {
    await trigger.click().catch(() => undefined);
  }

  const input = await firstVisible([
    page.locator('input[placeholder*="标签"]'),
    page.locator('input[placeholder*="添加标签"]'),
    page.locator('input[type="text"]').last(),
  ]);
  if (!input) return applied;

  for (const tag of tags.slice(0, 5)) {
    if (await chooseSuggestion(page, input, tag, timeoutMs)) {
      applied.push(tag);
    }
  }
  return applied;
}

async function applyColumn(page: Page, column: string | undefined, timeoutMs: number): Promise<string | undefined> {
  if (!column) return undefined;
  const indexedInput = page.locator("input.byte-select__input").nth(1);
  if (await indexedInput.count() > 0 && await indexedInput.isVisible().catch(() => false)) {
    await chooseSuggestion(page, indexedInput, column, timeoutMs);
    return column;
  }

  const trigger = await firstVisible([
    page.getByText(/专栏/),
    page.getByRole("button", { name: /专栏/ }),
    page.locator('input[placeholder*="专栏"]'),
  ]);
  if (!trigger) return undefined;
  if ((await trigger.evaluate((element) => element.tagName)).toLowerCase() !== "input") {
    await trigger.click().catch(() => undefined);
  }
  const input = await firstVisible([
    page.locator('input[placeholder*="专栏"]'),
    page.locator('input[placeholder*="搜索专栏"]'),
    page.locator('input[type="text"]').last(),
  ]);
  if (!input) return undefined;
  await chooseSuggestion(page, input, column, timeoutMs);
  return column;
}

async function applyCover(page: Page, coverPath: string | undefined): Promise<string | undefined> {
  if (!coverPath) return undefined;
  const input = page.locator('input[type="file"]').first();
  if (await input.count() === 0) return undefined;
  try { await input.setInputFiles(coverPath); return coverPath; } catch { return undefined; }
}

async function applyVisibility(page: Page, visibility: string | undefined): Promise<string | undefined> {
  if (!visibility) return undefined;
  const trigger = await firstVisible([
    page.getByText(/可见性|权限|访问范围/),
    page.getByRole("button", { name: /可见性|权限|访问范围/ }),
  ]);
  if (!trigger) return undefined;
  await trigger.click().catch(() => undefined);
  const option = page.getByText(visibility, { exact: false }).first();
  if (await option.isVisible({ timeout: 2_000 }).catch(() => false)) {
    await option.click().catch(() => undefined);
    return visibility;
  }
  return undefined;
}

export async function clickSaveDraft(page: Page, timeoutMs: number): Promise<boolean> {
  const button = await firstVisible([
    page.getByRole("button", { name: /^(保存草稿|保存为草稿)$/ }),
    page.locator("button, a").filter({ hasText: /^(保存草稿|保存为草稿)$/ }),
  ]);
  if (!button) return false;
  // Attach before clicking: a fast response must not be missed.
  const saved = page.waitForResponse(async response => {
    if (response.request().method() !== "POST") return false;
    return isDraftSaveResponse(response.url(), response.status(), await response.json().catch(() => null));
  }, { timeout: timeoutMs }).then(() => true).catch(() => false);
  await button.click();
  return saved;
}

async function uploadImagesInMarkdown(
  page: Page,
  markdown: string,
  baseDir: string,
  timeoutMs: number
): Promise<{ markdown: string; warnings: string[] }> {
  const warnings: string[] = [];
  let updatedMarkdown = markdown;

  const imgRegex = /!\[([^\]]*)\]\(([^)]+)\)/g;
  const matches = [...markdown.matchAll(imgRegex)];

  if (matches.length === 0) {
    return { markdown, warnings };
  }

  const uploadedUrls = new Map<string, string>();
  const fileInput = page.locator("input[type='file'][accept*='image'], input[type='file']").first();
  const hasInput = await fileInput.count().then(c => c > 0).catch(() => false);

  if (!hasInput) {
    warnings.push("未定位到图片上传控件，无法上传本地图片。");
    return { markdown, warnings };
  }

  for (const match of matches) {
    const [fullMatch, altText, localPath] = match;

    if (localPath.startsWith("http://") || localPath.startsWith("https://") || localPath.startsWith("data:")) {
      continue;
    }

    const resolvedPath = path.resolve(baseDir, localPath);
    if (!fs.existsSync(resolvedPath)) {
      warnings.push(`本地图片不存在，跳过上传: ${resolvedPath}`);
      continue;
    }

    if (uploadedUrls.has(resolvedPath)) {
      const remoteUrl = uploadedUrls.get(resolvedPath)!;
      updatedMarkdown = updatedMarkdown.replace(fullMatch, `![${altText}](${remoteUrl})`);
      continue;
    }

    try {
      const responsePromise = page.waitForResponse(async (res) => {
        if (res.request().method() !== "POST") return false;
        const url = res.url();
        if (url.includes("bytedanceapi.com") || (url.includes("upload") && url.includes("image"))) {
          try {
            const json = await res.json();
            if (json.Result && Array.isArray(json.Result.Results) && json.Result.Results[0]?.Uri) {
              return true;
            }
          } catch(e) { }
        }
        return false;
      }, { timeout: Math.min(timeoutMs, 15_000) }).catch(() => null);

      await fileInput.setInputFiles(resolvedPath);

      const response = await responsePromise;
      if (!response) throw new Error("图片上传未确认");
      const json = await response.json();
      const uri = json.Result.Results[0].Uri;
      const remoteUrl = `https://p3-juejin.byteimg.com/${uri}~tplv-k3u1n-jj-mark:0:0:0:0:q75.image`;

      uploadedUrls.set(resolvedPath, remoteUrl);
      updatedMarkdown = updatedMarkdown.replace(fullMatch, `![${altText}](${remoteUrl})`);

      await page.waitForTimeout(500);

    } catch (e) {
      warnings.push(`图片上传失败 ${localPath}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return { markdown: updatedMarkdown, warnings };
}

export async function postArticle(options: PublishOptions): Promise<PublishResult> {
  const { browser, context } = await createContext(options.authFile, options.headless);
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(options.timeoutMs);

    await page.goto(JUEJIN_EDITOR_URL, { waitUntil: "domcontentloaded", timeout: options.timeoutMs });
    await page.waitForLoadState("networkidle", { timeout: options.timeoutMs }).catch(() => undefined);
    await page.waitForTimeout(2_000);

    if (page.url().toLowerCase().includes("login") || page.url().toLowerCase().includes("passport")) {
      throw new Error(`Editor redirected to login: ${page.url()}`);
    }

    await fillTitle(page, options.article.title);

    const baseDir = path.dirname(options.article.filePath);
    const { markdown: updatedContent, warnings } = await uploadImagesInMarkdown(
      page,
      options.article.content,
      baseDir,
      options.timeoutMs
    );

    await fillBody(page, updatedContent);
    const appliedTags = await applyTags(page, options.article.tags, options.timeoutMs);
    const appliedColumn = await applyColumn(page, options.article.column, options.timeoutMs);
    const appliedCover = await applyCover(page, options.article.cover);
    const appliedVisibility = await applyVisibility(page, options.article.visibility);

    if (options.article.tags.length && !appliedTags.length) warnings.push("未找到标签控件，需手动补充标签。");
    if (options.article.column && !appliedColumn) warnings.push("专栏未自动设置。");
    if (options.article.cover && !appliedCover) warnings.push("封面未自动设置。");
    if (options.article.visibility && !appliedVisibility) warnings.push("可见性未自动设置。");
    const ok = await clickSaveDraft(page, options.timeoutMs);
    if (!ok) warnings.push("未确认草稿保存成功；请先检查草稿箱，不自动重试。");

    await page.waitForTimeout(2_000);
    const articleUrl = page.url() === JUEJIN_EDITOR_URL ? undefined : page.url();
    const result: PublishResult = {
      mode: "draft",
      success: ok,
      title: options.article.title,
      articleUrl,
      articleId: articleUrl ? extractArticleIdFromUrl(articleUrl) : undefined,
      editorUrl: page.url(),
      appliedTags,
      appliedColumn,
      appliedCover,
      visibility: appliedVisibility,
      message: ok ? "草稿保存接口已确认成功（未正式发布）" : "未收到明确的草稿保存成功响应",
      warnings: warnings.length > 0 ? warnings : undefined,
    };

    return result;
  } finally {
    await context.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}

