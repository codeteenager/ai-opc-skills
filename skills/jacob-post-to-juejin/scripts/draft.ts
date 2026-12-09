import { createBrowser, type Browser, type Page } from "./agent-browser.js";
import { draftEditorUrl, isDraftSaveResponse, isDraftSaveUrl } from "./evidence.js";
import { inspectLogin } from "./login.js";
import { inspectImages } from "./images.js";
import type { DraftVerification } from "./types.js";

export interface EditorContent { title: string; body: string }
const normalized = (value: string) => value.replace(/\r\n?/g, "\n");

// Read editor data without filling, clicking save, or replaying platform requests.
export async function readEditorContent(page: Page): Promise<EditorContent | null> {
  return page.evaluate(() => {
    const visible = (e: Element) => {
      const style = getComputedStyle(e);
      return style.display !== "none" && style.visibility !== "hidden" && e.getClientRects().length > 0;
    };
    const title = Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input[placeholder*="标题"], textarea[placeholder*="标题"], [data-jacob-article-title]'))
      .find(visible);
    const mirror = Array.from(document.querySelectorAll(".CodeMirror")).find(visible) as
      (HTMLElement & { CodeMirror?: { getValue: () => string } }) | undefined;
    const body = Array.from(document.querySelectorAll<HTMLTextAreaElement>(
      'textarea[data-testid="markdown-editor"], textarea:not([placeholder*="标题"]):not([data-jacob-article-title])'))
      .find(e => visible(e) && !e.closest(".CodeMirror"));
    if (!title || (!mirror?.CodeMirror?.getValue && !body)) return null;
    return { title: title.value ?? title.innerText, body: mirror?.CodeMirror?.getValue ? mirror.CodeMirror.getValue() : body!.value };
  });
}

export async function waitForEditor(page: Page, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  do {
    if (await readEditorContent(page)) return;
    await page.waitForTimeout(Math.min(250, Math.max(1, deadline - Date.now())));
  } while (Date.now() < deadline);
  throw new Error("标题和 Markdown 编辑器未就绪；未填写或重新提交文章");
}

// An optional explicit save is clicked at most once. Autosave needs no button.
export async function clickSaveDraft(page: Page): Promise<boolean> {
  for (const locator of [
    page.getByRole("button", { name: /^(保存草稿|保存为草稿)$/ }),
    page.locator("button, a").filter({ hasText: /^(保存草稿|保存为草稿)$/ }),
  ]) {
    if (await locator.count() > 0 && await locator.first().isVisible()) {
      await locator.first().click();
      return true;
    }
  }
  return false;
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
  const remaining = () => Math.max(1, deadline - Date.now());
  const verification: DraftVerification = {
    checkedInFreshSession: false, titleMatches: false, bodyMatches: false, saveResponseObserved: false,
    imageCount: 0, localImageCount: 0,
  };
  let target: string | undefined;
  let reader: Awaited<ReturnType<typeof createBrowser>> | undefined;
  let readerPage: Page | undefined;
  let message: string | undefined;
  try {
    do {
      if (context.closed) throw new Error("流程已取消，未继续核验草稿");
      source.setDefaultTimeout(remaining());
      if (baseline) {
        const responses = await source.responsesSince(baseline,
          response => response.request().method() === "POST" && isDraftSaveUrl(response.url()), remaining()).catch(() => []);
        for (const response of responses) {
          if (isDraftSaveResponse(response.url(), response.status(), await response.json().catch(() => null))) {
            verification.saveResponseObserved = true;
          }
        }
      }
      await source.refreshUrl();
      const current = draftEditorUrl(source.url());
      if (target && current !== target) throw new Error("编辑器草稿地址发生变化，停止核验，不自动重新提交");
      target ??= current;
      if (target) {
        if (!reader) {
          reader = await factory(await context.storageState(), true);
          const page = await reader.context.newPage();
          page.setDefaultTimeout(remaining());
          await page.goto(target, { waitUntil: "domcontentloaded", timeout: remaining() });
          const identity = await inspectLogin(page);
          if (identity.status !== "authenticated" || identity.userId !== userId) {
            throw new Error("新无头 session 未验证同一账号，不能确认草稿落库");
          }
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
    source.setDefaultTimeout(timeoutMs);
    if (reader) await reader.browser.close().catch(() => undefined);
  }
  return { editorUrl: target, verification, message };
}
