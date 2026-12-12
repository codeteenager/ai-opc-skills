import { randomUUID } from "node:crypto";
import { createBrowser, type Page, type Response, type StorageState } from "./agent-browser.js";
import { CREATE, READ, FOLLOWING } from "./common.js";
import { checkBlocked, waitForAccount } from "./login.js";

export interface Post {
  id: string; content: string; user: { username: string }; createdAt: string;
}
export interface Result {
  success: boolean; submitted: boolean; account: string; content: string;
  attemptedAt?: string; postId?: string; postUrl?: string; message?: string;
  verification?: { checkedInFreshSession: boolean; accountMatches: boolean; bodyMatches: boolean };
  warnings?: string[];
}
export function postData(value: unknown): Post | undefined {
  const data = (value as { data?: Post })?.data;
  return data && typeof data.id === "string" && /^[A-Za-z0-9_-]+$/.test(data.id)
    && typeof data.content === "string" && typeof data.user?.username === "string"
    && typeof data.createdAt === "string" && Number.isFinite(Date.parse(data.createdAt)) ? data : undefined;
}
export function matches(post: Post, content: string, account: string, since: number): boolean {
  const time = Date.parse(post.createdAt);
  return post.content === content && post.user.username === account && time >= since - 5000 && time <= Date.now() + 5000;
}
export function isEndpoint(response: Response, endpoint: string, method: string): boolean {
  try { return new URL(response.url()).pathname === endpoint && response.request().method() === method; }
  catch { return false; }
}
// Prefer the same Lexical text model used by Jike's onChange handler. innerText
// alone can add an extra visual newline for a blank <div><br></div>.
export function editorContent(element: HTMLElement): string {
  const editor = (element as HTMLElement & { __lexicalEditor?: {
    getEditorState: () => { read: (fn: () => string) => string; _nodeMap?: Map<string, { getTextContent: () => string }> };
  } }).__lexicalEditor;
  if (editor) {
    const state = editor.getEditorState();
    return state.read(() => {
      const root = state._nodeMap?.get("root");
      if (!root || typeof root.getTextContent !== "function") throw new Error("即刻编辑器模型变化，不能核实原文");
      return root.getTextContent();
    });
  }
  function text(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent || "";
    if (!(node instanceof HTMLElement)) return "";
    if (node.tagName === "BR") return "\n";
    if (node.childNodes.length === 1 && node.firstChild instanceof HTMLBRElement) return "";
    const lines: string[] = []; let inline = "", hasInline = false;
    for (const child of node.childNodes) {
      if (child instanceof HTMLElement && /^(P|DIV)$/.test(child.tagName)) {
        if (hasInline) { lines.push(inline); inline = ""; hasInline = false; }
        lines.push(text(child));
      } else { inline += text(child); hasInline = true; }
    }
    if (hasInline) lines.push(inline);
    return lines.join("\n");
  }
  return text(element);
}
export async function prepareEditor(page: Page, content: string): Promise<string> {
  await checkBlocked(page);
  const editor = page.locator('.content-editor[contenteditable="true"]');
  if (await editor.count() !== 1 || !await editor.isVisible()) throw new Error("即刻正文编辑器未找到或不唯一，不尝试其他页面");
  const before = await editor.evaluate(editorContent);
  if (before) throw new Error("编辑器已有草稿，停止而不覆盖；请用户在 App/网页处理后再试");
  await editor.fill(content);
  // Lexical state updates asynchronously. Never send keyboard shortcuts.
  let exact = false;
  for (let i = 0; i < 20; i++) {
    if (await editor.evaluate(editorContent) === content) { exact = true; break; }
    await page.waitForTimeout(100);
  }
  if (!exact) throw new Error("编辑器正文与原文不完全一致，不发布或截断");
  const marker = `jike-${randomUUID()}`;
  await editor.evaluate((e, id) => {
    const form = e.closest("form");
    if (!form) throw new Error("正文没有所属发布表单");
    if (form.querySelector("img,video")) throw new Error("表单出现图片/视频附件或链接预览，需要用户另行确认，不自动发送");
    if (Array.from(form.querySelectorAll<HTMLInputElement>('input[type="file"]')).some(i => i.files?.length)) throw new Error("表单带有非本次授权的附件");
    const topic = form.querySelector<HTMLInputElement>('input[placeholder="未选择圈子"]');
    if (!topic || topic.value) throw new Error("无法确认圈子为空；本技能不选择圈子");
    const buttons = Array.from(form.querySelectorAll<HTMLButtonElement>('button[type="submit"]'))
      .filter(b => b.textContent?.trim() === "发送");
    if (buttons.length !== 1 || buttons[0].disabled) throw new Error("发送按钮禁用或不唯一");
    buttons[0].setAttribute("data-jacob-jike-send", id);
  }, marker);
  return `[data-jacob-jike-send="${marker}"]`;
}
export async function submitOnce(page: Page, button: string, content: string, account: string, timeoutMs: number,
  onSubmitting = (_since: number) => {}): Promise<{ post?: Post; since: number }> {
  if (await waitForAccount(page, timeoutMs) !== account) throw new Error("发布前账号改变，停止");
  if (await page.locator('.content-editor[contenteditable="true"]').evaluate(editorContent) !== content) throw new Error("发布前正文发生变化，停止");
  await checkBlocked(page);
  const baseline = await page.responseBaseline();
  const since = Date.now();
  // This is the only external write. A click timeout is ambiguous, never retried.
  onSubmitting(since);
  await page.locator(button).click();
  const response = await page.waitForResponse(() => true, {
    baseline, timeout: timeoutMs, filter: r => isEndpoint(r, CREATE, "POST"),
  });
  if (response.status() !== 200) throw new Error("本次发送返回非成功状态，不重发");
  const post = postData(await response.json());
  return { since, post };
}
export async function verifyInPage(page: Page, post: Post, content: string, account: string, since: number, timeoutMs: number): Promise<boolean> {
  if (!page.navigationBaseline) throw new Error("缺少本次导航基线，不确认旧响应");
  if (await waitForAccount(page, timeoutMs) !== account) return false;
  const response = await page.waitForResponse(async r => {
    if (r.status() !== 200) return false;
    const data = postData(await r.json());
    return data?.id === post.id && matches(data, content, account, since);
  }, { baseline: page.navigationBaseline, timeout: timeoutMs, filter: r => isEndpoint(r, READ, "GET") });
  return !!response;
}
export async function verifyPost(state: StorageState, post: Post, content: string, account: string, since: number, timeoutMs: number): Promise<boolean> {
  const reader = await createBrowser(state, true, undefined, timeoutMs);
  try {
    const page = await reader.context.newPage();
    page.setDefaultTimeout(timeoutMs);
    await page.goto(`https://web.okjike.com/u/${encodeURIComponent(account)}/post/${encodeURIComponent(post.id)}`);
    return await verifyInPage(page, post, content, account, since, timeoutMs);
  } finally { await reader.browser.close(); }
}
export async function publishInPage(page: Page, content: string, account: string, timeoutMs: number,
  verify = verifyPost): Promise<Result> {
  const result: Result = { success: false, submitted: false, account, content };
  try {
    if (await waitForAccount(page, timeoutMs) !== account) throw new Error("账号不符，不填写或发送正文");
    const button = await prepareEditor(page, content);
    const { post, since } = await submitOnce(page, button, content, account, timeoutMs, since => {
      // submitted means the click may have taken effect, not confirmed success.
      result.submitted = true; result.attemptedAt = new Date(since).toISOString();
    });
    if (post) { result.postId = post.id; result.postUrl = `https://web.okjike.com/u/${encodeURIComponent(account)}/post/${post.id}`; }
    if (!post || !matches(post, content, account, since)) throw new Error("本次响应缺少或不匹配动态 ID、作者、时间和完整正文");
    const state = await page.browser.storageState(timeoutMs);
    const confirmed = await verify(state, post, content, account, since, timeoutMs);
    result.verification = { checkedInFreshSession: confirmed, accountMatches: confirmed, bodyMatches: confirmed };
    result.success = confirmed;
    if (!confirmed) result.message = "新会话未核验通过；请读回同一动态，不重发";
  } catch (error) {
    result.message = `${error instanceof Error ? error.message : String(error)}；${result.submitted ? "发送可能已生效，" : ""}不自动重发`;
  }
  return result;
}
export { FOLLOWING };
