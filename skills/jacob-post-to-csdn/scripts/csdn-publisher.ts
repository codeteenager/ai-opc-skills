import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { Page } from './agent-browser.js';
import { createContext } from './auth.js';
import { inspectImages, rewriteImages, replaceImageDestination, imageMimeType } from './images.js';
import { confirmDraft, clickSaveDraft, waitForEditor, TITLE_SELECTOR, BODY_SELECTOR, readEditorContent } from './draft.js';
import { ensureAuthenticated, saveVerifiedState, stateOutputPath, fileFingerprint, emitQr, emitLoginProgress, watchLoginSignals } from './login.js';
import { CREATOR_HOME_URL, EDITOR_URL, metadataWarnings, extractArticleIdFromUrl } from './common.js';
import { isImageUploadUrl, uploadedImageUrl, isDraftSaveUrl, isDraftSaveResponse, draftId, draftEditorUrl } from './evidence.js';
import type { PublishRequest, PublishResult } from './types.js';

// Exact factory welcome document observed in the current CSDN Markdown editor.
// A different starter document or user draft must not be cleared by guessing its prefix.
export function isReplaceableInitialEditor(content: {title: string; body: string}): boolean {
  return !content.body.trim() || content.title === '【无标题】'
    && createHash('sha256').update(content.body).digest('hex') === '135e1417b75b60c777b4996d05326e1c91518cafed4bd5e067b3788836ade5f4';
}

export async function fillTitle(page: Page, title: string): Promise<void> {
  let inputs = page.locator(TITLE_SELECTOR);
  let input;
  for (let i = 0; i < await inputs.count(); i++) if (await inputs.nth(i).isVisible()) { input = inputs.nth(i); break; }
  if (!input) {
    const display = page.locator('.article-bar__title-display').first();
    if (!await display.count() || !await display.isVisible()) throw new Error('未定位到 CSDN 标题控件');
    await display.click(); // Real activation only: no forced click or style changes.
    const deadline = Date.now() + 3000;
    do {
      inputs = page.locator(TITLE_SELECTOR);
      for (let i = 0; i < await inputs.count(); i++) if (await inputs.nth(i).isVisible()) { input = inputs.nth(i); break; }
      if (input) break;
      await page.waitForTimeout(100);
    } while (Date.now() < deadline);
  }
  if (!input) throw new Error('CSDN 标题输入框未激活，停止操作');
  await input.fill(title);
  if (await input.evaluate(e => (e as HTMLInputElement).value) !== title) throw new Error('标题写入后核对失败');
  // Let CSDN commit the title on blur, before images/body edits.
  await page.locator(BODY_SELECTOR).first().click();
}
export function editorMarkdown(content: string): string {
  const normalized = content.replace(/\r\n?/g, '\n');
  return normalized.endsWith('\n') ? normalized : `${normalized}\n`;
}
export async function fillBody(page: Page, content: string, readTimeoutMs = 3000): Promise<string> {
  const editor = page.locator(BODY_SELECTOR);
  if (await editor.count() !== 1 || !await editor.isVisible()) throw new Error('CSDN Markdown 编辑器缺失或不唯一');
  const expected = editorMarkdown(content);
  if (expected.length > 250000) throw new Error('正文超过 CSDN 编辑器的 250000 字符上限，未写入');
  // Use the same content/patchCurrent action as CLEdit's contentChanged handler.
  // Native insertText loses multiline Markdown; never fall back after a model write.
  await editor.evaluate(async (e, value) => {
    let host: HTMLElement | null = e.parentElement;
    while (host) {
      const store = (host as HTMLElement & { __vue__?: { $store?: {
        getters: Record<string, unknown>; dispatch: (action: string, value: unknown) => Promise<unknown>;
      } } }).__vue__?.$store;
      if (store) {
        const current = store.getters["content/current"] as { id?: string; text?: unknown } | undefined;
        if (!current?.id || typeof current.text !== "string" || store.getters["content/isCurrentEditable"] !== true) {
          throw new Error('CSDN 当前 Markdown 模型未就绪或不可编辑');
        }
        await store.dispatch("content/patchCurrent", { ...current, text: value });
        const after = store.getters["content/current"] as { id?: string } | undefined;
        if (after?.id !== current.id) throw new Error('正文模型 ID 发生变化，停止操作');
        return;
      }
      host = host.parentElement;
    }
    throw new Error('CSDN Markdown 模型适配不可用，未尝试键盘或富文本写入');
  }, expected);
  // CSDN model updates/hydration can be asynchronous; repeat reads, never writes.
  const deadline = Date.now() + readTimeoutMs;
  let lastBody: string | undefined;
  do {
    const actual = await readEditorContent(page);
    lastBody = actual?.body;
    if (actual?.body.replace(/\r\n?/g, '\n') === expected) return expected;
    await page.waitForTimeout(100);
  } while (Date.now() < deadline);
  let mismatch = 0;
  if (lastBody !== undefined) while (mismatch < lastBody.length && lastBody[mismatch] === expected[mismatch]) mismatch++;
  throw new Error(`Markdown 正文写入后核对失败（预期 ${expected.length} 字符，读回 ${lastBody?.length ?? '未就绪'} 字符，首个差异位置 ${mismatch}）；不尝试追加或再次写入`);
}
async function dropImage(page: Page, file: string): Promise<void> {
  const mime = imageMimeType(file);
  if (!mime) throw new Error('图片格式不支持，未拖放上传');
  await page.evaluate(({selector, b64, name, mime}) => {
    const editors = document.querySelectorAll(selector);
    if (editors.length !== 1) throw new Error('图片拖放目标不唯一');
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([bytes], name, {type: mime}));
    for (const type of ['dragenter', 'dragover', 'drop']) editors[0].dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: dt}));
  }, {selector: BODY_SELECTOR, b64: fs.readFileSync(file).toString('base64'), name: path.basename(file), mime});
}
export async function uploadImagesInMarkdown(page: Page, markdown: string, baseDir: string, timeoutMs: number) {
  const images = inspectImages(markdown, baseDir);
  const warnings = images.filter(i => i.warning).map(i => `${i.url}: ${i.warning}`);
  const matches = images.filter(i => i.kind === 'local' && !i.warning);
  const uploaded = new Map<string, string>();
  const replacements: Array<{range: Array<number | undefined>; value: string}> = [];
  if (!matches.length) return {markdown, warnings};
  const input = page.locator('div.uploadPicture input[type="file"]');
  const count = await input.count();
  if (count > 1 || (count === 0 && await page.locator(BODY_SELECTOR).count() !== 1)) {
    warnings.push('正文图片上传目标缺失或不唯一；未猜测其他上传控件。');
    return {markdown, warnings};
  }
  for (const image of matches) {
    const file = image.localPath!;
    let remote = uploaded.get(file);
    if (!remote) {
      const controller = new AbortController();
      try {
        const baseline = await page.responseBaseline();
        const pending = page.waitForResponse(async response => !!uploadedImageUrl(response.url(), response.status(), await response.json().catch(() => null)),
          {baseline, signal: controller.signal, timeout: Math.min(timeoutMs, 20000),
            filter: response => response.request().method() === 'POST' && isImageUploadUrl(response.url())})
          .then(response => ({response}), error => ({error}));
        // Select ONE original route beforehand. Never drop again after uncertain input upload.
        if (count === 1) await input.setInputFiles(file); else await dropImage(page, file);
        const result = await pending;
        if (!('response' in result)) throw new Error('图片上传响应未确认');
        remote = uploadedImageUrl(result.response.url(), result.response.status(), await result.response.json());
        if (!remote) throw new Error('图片上传结果无效');
        if ([...uploaded.values()].includes(remote)) throw new Error('不同图片返回相同地址，响应可能错配');
        uploaded.set(file, remote);
      } catch {
        warnings.push(`图片上传未确认：${path.basename(file)}；停止后续上传，不自动切换方式重试。`);
        break;
      } finally { controller.abort(); }
    }
    const original = markdown.slice(image.sourceRange[0], image.sourceRange[1]);
    const value = image.reference
      ? `![${(image.alt || '').replace(/[\\[\]]/g, '\\$&')}](${remote}${image.title ? ` "${image.title.replace(/["\\]/g, '\\$&')}"` : ''})`
      : replaceImageDestination(original, remote);
    if (value === original) throw new Error('图片 AST 替换失败');
    replacements.push({range: image.sourceRange, value});
  }
  return {markdown: rewriteImages(markdown, replacements), warnings};
}
export async function publishArticle(request: PublishRequest): Promise<PublishResult> {
  const output = stateOutputPath(request.authFile), fingerprint = fileFingerprint(output);
  const {browser, context} = await createContext(request.authFile, request.headless, request.timeoutMs);
  const unwatch = watchLoginSignals(browser);
  let activePage: Page | undefined, editBaseline: Set<string> | undefined;
  let flowWarnings: string[] = [];
  let editsStarted = false, phase = '登录检查';
  try {
    const page = await context.newPage(); page.setDefaultTimeout(request.timeoutMs);
    activePage = page;
    await page.goto(CREATOR_HOME_URL, {waitUntil: 'domcontentloaded', timeout: request.timeoutMs});
    const login = await ensureAuthenticated(page, {timeoutMs: request.timeoutMs, loginTimeoutMs: request.loginTimeoutMs,
      qrOutputPath: request.qrOutputPath, onQr: emitQr, onProgress: emitLoginProgress});
    if (login.loginPerformed) await saveVerifiedState(context, login.userId, output, fingerprint, request.timeoutMs);
    await page.goto(EDITOR_URL, {waitUntil: 'domcontentloaded', timeout: request.timeoutMs});
    const location = new URL(page.url());
    if (location.protocol !== 'https:' || location.hostname !== 'editor.csdn.net' || location.pathname !== '/md/' || location.searchParams.has('articleId')) throw new Error('编辑器重定向到非预期页面或已有草稿，未填写文章');
    // Dismiss only known onboarding controls, never force past blocking UI.
    const hint = page.getByRole('button', {name: /^我知道了$/}).first();
    if (await hint.count() && await hint.isVisible()) await hint.click();
    await waitForEditor(page, request.timeoutMs);
    const initial = await readEditorContent(page);
    if (!initial || !isReplaceableInitialEditor(initial)) throw new Error('新编辑器已有非默认正文，停止操作以免覆盖未授权内容');
    const baseline = await page.responseBaseline().catch(() => undefined);
    editBaseline = baseline;
    editsStarted = true;
    phase = '初始化编辑器';
    if (initial.body) await fillBody(page, '');
    phase = '填写标题';
    await fillTitle(page, request.article.title);
    phase = '正文图片上传';
    const {markdown, warnings} = await uploadImagesInMarkdown(page, request.article.body, path.dirname(request.article.filePath), request.timeoutMs);
    flowWarnings = warnings;
    phase = '正文模型写入与核对';
    const finalBody = await fillBody(page, markdown);
    warnings.push(...metadataWarnings(request.article));
    if (!baseline) warnings.push('保存响应捕获不可用，将以独立 session 草稿读回核验为准。');
    phase = '保存草稿';
    try {
      if (!await clickSaveDraft(page)) warnings.push('未找到明确的保存草稿按钮；不点击正式发布，将尝试读回同一草稿。');
    } catch { warnings.push('保存按钮操作结果不明确，未重复点击，将核验同一草稿。'); }
    phase = '独立会话读回';
    const result = await confirmDraft(page, context, login.userId, {title: request.article.title, body: finalBody}, baseline, request.timeoutMs);
    const v = result.verification;
    const success = v.checkedInFreshSession && v.titleMatches && v.bodyMatches && !result.message;
    if (!success) warnings.push('草稿保存未确认；先检查草稿箱，不自动重新提交。');
    if (v.localImageCount) warnings.push(`读回正文仍有 ${v.localImageCount} 个本地图片链接，需手动处理。`);
    return {mode: 'draft', success, title: request.article.title, editorUrl: result.editorUrl || page.url(),
      articleUrl: result.editorUrl, articleId: result.editorUrl ? extractArticleIdFromUrl(result.editorUrl) : undefined,
      appliedTags: [], verification: v, warnings: warnings.length ? warnings : undefined,
      message: success ? '草稿已在新无头 session 中读回核验，标题和正文一致（未正式发布）' : result.message};
  } catch (error) {
    if (!editsStarted || !activePage) throw error;
    // Report an owned draft ID if available, but never repeat a write or claim persistence.
    const ids = new Set<string>();
    await activePage.refreshUrl().catch(() => undefined);
    const current = draftEditorUrl(activePage.url());
    if (current) ids.add(extractArticleIdFromUrl(current)!);
    if (editBaseline) {
      const responses = await activePage.responsesSince(editBaseline,
        r => r.request().method() === 'POST' && isDraftSaveUrl(r.url())).catch(() => []);
      for (const response of responses) {
        const data = await response.json().catch(() => null);
        if (isDraftSaveResponse(response.url(), response.status(), data)) ids.add(draftId(data)!);
      }
    }
    const id = ids.size === 1 ? [...ids][0] : undefined;
    const url = id ? `https://editor.csdn.net/md/?articleId=${id}` : undefined;
    return {mode:'draft', success:false, title:request.article.title, articleId:id, editorUrl:url || activePage.url(),
      articleUrl:url, appliedTags:[], message:`${phase}：${error instanceof Error ? error.message : String(error)}`,
      warnings:[...new Set([...flowWarnings, ...metadataWarnings(request.article),
        '流程已停止，未重复上传、保存或创建；请先检查草稿箱。',
        ...(ids.size > 1 ? ['发现多个草稿 ID，未选择或继续写入。'] : [])])]};
  } finally { unwatch(); await browser.close().catch(() => undefined); }
}
