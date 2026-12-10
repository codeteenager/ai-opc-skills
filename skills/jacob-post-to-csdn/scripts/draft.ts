import { createBrowser, type Browser, type Page, type StorageState } from "./agent-browser.js";
import { draftEditorUrl, isDraftSaveResponse, isDraftSaveUrl, draftId } from "./evidence.js";
import { inspectLogin } from "./login.js";
import { inspectImages } from "./images.js";
import type { DraftVerification } from "./types.js";
import { CREATOR_HOME_URL } from "./common.js";

export interface EditorContent { title: string; body: string }
const normalized = (value: string) => value.replace(/\r\n?/g, "\n");

export function readbackState(state: StorageState): StorageState {
  // Preserve login data, not the editing origin's unsaved local draft cache.
  return { ...state, origins: state.origins.filter(value => {
    if (!value || typeof value !== "object") return false;
    const origin = (value as { origin?: unknown }).origin;
    try { return typeof origin === "string" && new URL(origin).hostname !== "editor.csdn.net"; }
    catch { return false; }
  }) };
}

export const TITLE_SELECTOR = "input.article-bar__title, input.article-bar__title--input, #txtTitle, textarea.input__title, input[placeholder*='标题'], textarea[placeholder*='标题']";
export const BODY_SELECTOR = "pre.editor__inner[contenteditable='true']";

// Read the CSDN Markdown editor only; no rich-text/iframe/unspecified contenteditable fallback.
export async function readEditorContent(page: Page): Promise<EditorContent | null> {
  return page.evaluate(({titleSelector, bodySelector}) => {
    const visible = (e: Element) => {
      const s = getComputedStyle(e);
      return s.display !== 'none' && s.visibility !== 'hidden' && e.getClientRects().length > 0;
    };
    const title = Array.from(document.querySelectorAll<HTMLInputElement>(titleSelector)).find(visible);
    const display = Array.from(document.querySelectorAll<HTMLElement>('.article-bar__title-display')).find(visible);
    const body = Array.from(document.querySelectorAll<HTMLElement>(bodySelector)).find(visible);
    if ((!title && !display) || !body) return null;
    let host: HTMLElement | null = body.parentElement;
    let modelText: string | undefined;
    while (host) {
      const store = (host as HTMLElement & { __vue__?: { $store?: { getters: Record<string, unknown> } } }).__vue__?.$store;
      if (store) {
        const current = store.getters["content/current"] as { id?: string; text?: unknown } | undefined;
        if (!current?.id || typeof current.text !== "string") return null;
        modelText = current.text;
        break;
      }
      host = host.parentElement;
    }
    // CSDN highlights each LF as <span class=lf><br><span class=hd-lf>\n</span>.
    // innerText adds layout section breaks; plain textContent loses native bare BRs.
    const markdownText = (node: Node): string => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent || "";
      if (node instanceof Element) {
        if (node.classList.contains("lf") && node.querySelector(":scope > .hd-lf")) return node.textContent || "\n";
        if (node.tagName === "BR") return "\n";
      }
      return Array.from(node.childNodes).map(markdownText).join("");
    };
    return {title: title ? title.value : display!.textContent || '', body: modelText ?? markdownText(body)};
  }, {titleSelector: TITLE_SELECTOR, bodySelector: BODY_SELECTOR});
}
export async function waitForEditor(page: Page, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  do {
    if (await readEditorContent(page)) return;
    await page.waitForTimeout(Math.min(250, Math.max(1, deadline - Date.now())));
  } while (Date.now() < deadline);
  throw new Error('CSDN 标题和 Markdown 编辑器未就绪；未填写或重新提交文章');
}
async function visibleDraftButton(page: Page) {
  const buttons = page.getByRole('button', {name: /^(保存草稿|保存为草稿)$/});
  for (let i = 0; i < await buttons.count(); i++) if (await buttons.nth(i).isVisible()) return buttons.nth(i);
  return null;
}
// The bar launcher opens settings, NOT final publication. Only exact draft-save may be confirmed.
export async function clickSaveDraft(page: Page): Promise<boolean> {
  let button = await visibleDraftButton(page);
  if (!button) {
    const launcher = page.locator('.article-bar__publish button, button.article-bar__publish').first();
    if (!await launcher.count() || !await launcher.isVisible()) return false;
    await launcher.click();
    const deadline = Date.now() + 5000;
    do {
      button = await visibleDraftButton(page);
      if (button) break;
      await page.waitForTimeout(200);
    } while (Date.now() < deadline);
  }
  if (!button) return false;
  await button.click();
  return true;
}

export function compareEditorContent(actual: EditorContent, expected: EditorContent) {
  return {
    titleMatches: normalized(actual.title) === normalized(expected.title),
    bodyMatches: normalized(actual.body) === normalized(expected.body),
  };
}

// Only repeat read-only navigation to the SAME draft; never retry editing/creating.
export async function confirmDraft(
  source: Page, context: Browser, userId: string, expected: EditorContent,
  baseline: Set<string> | undefined, timeoutMs: number,
  factory: typeof createBrowser = createBrowser,
): Promise<{ editorUrl?: string; verification: DraftVerification; message?: string }> {
  const deadline = Date.now() + timeoutMs;
  const remaining = () => {
    const ms = deadline - Date.now();
    if (ms <= 0) throw new Error("草稿核验超时：读回内容未与最终标题、正文一致，或未取得可读回的草稿 ID");
    return ms;
  };
  const verification: DraftVerification = {
    checkedInFreshSession: false, titleMatches: false, bodyMatches: false, saveResponseObserved: false,
    imageCount: 0, localImageCount: 0,
  };
  let target: string | undefined;
  let reader: Awaited<ReturnType<typeof createBrowser>> | undefined;
  let readerPage: Page | undefined;
  let message: string | undefined;
  try {
    source.setDeadline(deadline);
    do {
      if (context.closed) throw new Error("流程已取消，未继续核验草稿");
      source.setDefaultTimeout(remaining());
      if (baseline) {
        const responses = await source.responsesSince(baseline,
          response => response.request().method() === "POST" && isDraftSaveUrl(response.url()), remaining()).catch(() => []);
        for (const response of responses) {
          if (isDraftSaveResponse(response.url(), response.status(), await response.json().catch(() => null))) {
            verification.saveResponseObserved = true;
            const id = draftId(await response.json());
            if (id) {
              const responseTarget = `https://editor.csdn.net/md/?articleId=${id}`;
              if (target && target !== responseTarget) throw new Error('保存响应包含不同草稿 ID，停止核验');
              target ??= responseTarget;
            }
          }
        }
      }
      await source.refreshUrl();
      const current = draftEditorUrl(source.url());
      if (target && current && current !== target) throw new Error("编辑器草稿地址发生变化，停止核验，不自动重新提交");
      target ??= current;
      if (target) {
        if (!reader) {
          const state = readbackState(await context.storageState(remaining()));
          reader = await factory(state, true, undefined, remaining());
          const page = await reader.context.newPage();
          page.setDeadline(deadline);
          page.setDefaultTimeout(remaining());
          await page.goto(CREATOR_HOME_URL, { waitUntil: "domcontentloaded", timeout: remaining() });
          let identity;
          const identityDeadline = Math.min(deadline, Date.now() + 10000);
          do {
            identity = await inspectLogin(page);
            if (identity.status !== "unknown") break;
            await page.waitForTimeout(Math.min(250, remaining()));
          } while (Date.now() < identityDeadline);
          if (identity.status !== "authenticated" || identity.userId !== userId) {
            throw new Error("新无头 session 未验证同一账号，不能确认草稿落库");
          }
          await page.goto(target, { waitUntil: "domcontentloaded", timeout: remaining() });
          readerPage = page;
        } else {
          readerPage!.setDefaultTimeout(remaining());
          await readerPage!.goto(target, { waitUntil: "domcontentloaded", timeout: remaining() });
        }
        const page = readerPage!;
        if (draftEditorUrl(page.url()) !== target) throw new Error("读回页面未停留在目标草稿，不能确认保存");
        // Wait for loading/hydration without reopening or creating any draft.
        let actual: EditorContent | null;
        do {
          actual = await readEditorContent(page);
          remaining(); // Do not accept a matching read that completed after the deadline.
          if (actual && actual.body !== "") break;
          await page.waitForTimeout(Math.min(250, remaining()));
        } while (Date.now() < deadline);
        if (actual) {
          verification.checkedInFreshSession = true;
          Object.assign(verification, compareEditorContent(actual, expected));
          const images = inspectImages(actual.body, "/");
          verification.imageCount = images.length;
          verification.localImageCount = images.filter(image => image.kind === "local").length;
          if (context.closed) throw new Error("流程已取消，未确认草稿保存");
          if (verification.titleMatches && verification.bodyMatches) return { editorUrl: target, verification };
        }
      }
      await source.waitForTimeout(Math.min(750, remaining()));
    } while (Date.now() < deadline);
    message = target ? "目标草稿读回内容未与最终标题、正文一致" : "未取得可读回的草稿 ID";
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
  } finally {
    source.setDeadline();
    source.setDefaultTimeout(timeoutMs);
    if (reader) await reader.browser.close().catch(() => undefined);
  }
  return { editorUrl: target, verification, message };
}
