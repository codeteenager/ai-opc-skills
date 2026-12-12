/**
 * Narrow browser port for the Jike publishing workflow.
 * Every browser command runs through agent-browser; there is no Playwright fallback.
 * This is not a general Playwright implementation.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";

export interface Cookie {
  name: string; value: string; domain: string; path: string; expires: number;
  httpOnly: boolean; secure: boolean; sameSite: "None" | "Lax" | "Strict";
}
export interface StorageState { cookies: Cookie[]; origins: unknown[] }
export type CommandRunner = (args: string[], input: string | undefined, timeoutMs: number) => Promise<any>;
type Match = { value: string; regex?: string; exact?: boolean };
type Step = { kind: string; selector?: string; match?: Match; role?: string; index?: number };
type Query = Step[];
const match = (value: string | RegExp, exact = false): Match =>
  value instanceof RegExp ? { value: value.source, regex: value.flags } : { value, exact };
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function remainingTime(deadline: number): number {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error("agent-browser 超时预算已耗尽；不继续或重放操作");
  return remaining;
}

// Sent as trusted, fixed code via eval --stdin; selectors and values are serialized data.
function resolveElements(query: Query, root: Document | Element = document): Element[] {
  const normalize = (s: string) => s.replace(/\s+/g, " ").trim();
  const matches = (s: string, m: Match) => m.regex !== undefined
    ? new RegExp(m.value, m.regex).test(s)
    : m.exact ? normalize(s) === normalize(m.value) : normalize(s).includes(normalize(m.value));
  const text = (e: Element) => e.textContent || "";
  function name(e: Element): string {
    const labelled = e.getAttribute("aria-labelledby");
    if (labelled) return labelled.split(/\s+/).map(id => e.ownerDocument.getElementById(id)?.textContent || "").join(" ");
    return e.getAttribute("aria-label") || Array.from((e as HTMLInputElement).labels || []).map(l => l.textContent).join(" ")
      || e.getAttribute("alt") || text(e) || (e as HTMLInputElement).value || e.getAttribute("title") || "";
  }
  function role(e: Element): string {
    const explicit = e.getAttribute("role"); if (explicit) return explicit.split(/\s+/)[0];
    const tag = e.tagName.toLowerCase(), type = (e as HTMLInputElement).type;
    if (tag === "button" || (tag === "input" && ["button", "submit", "reset", "image"].includes(type))) return "button";
    if (tag === "a" && e.hasAttribute("href")) return "link";
    if (tag === "dialog") return "dialog";
    if (tag === "textarea" || (tag === "input" && ["text", "search", "email", "url", "tel", "password"].includes(type))) return "textbox";
    if (tag === "input" && ["radio", "checkbox"].includes(type)) return type;
    if (tag === "select") return "combobox";
    return "";
  }
  let elements: Array<Document | Element> = [root];
  for (const step of query) {
    if (step.kind === "index") {
      const i = step.index! < 0 ? elements.length + step.index! : step.index!;
      elements = elements[i] ? [elements[i]] : []; continue;
    }
    elements = elements.flatMap(scope => {
      if (step.kind === "css") return Array.from(scope.querySelectorAll(step.selector!));
      const all = Array.from(scope.querySelectorAll("*"));
      if (step.kind === "role") return all.filter(e => role(e) === step.role && (!step.match || matches(normalize(name(e)), step.match)));
      // Prefer the innermost text match, rather than a whole-page ancestor.
      return all.filter(e => matches(text(e), step.match!) && !Array.from(e.children).some(c => matches(text(c), step.match!)));
    });
    elements = [...new Set(elements)];
  }
  return elements as Element[];
}

function visible(e: Element | undefined): boolean {
  if (!e) return false;
  const style = e.ownerDocument.defaultView!.getComputedStyle(e);
  return style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse" && e.getClientRects().length > 0;
}

export class Browser {
  readonly session = `jacob-post-${randomUUID()}`;
  readonly directory = fs.mkdtempSync(path.join(os.tmpdir(), "jacob-agent-browser-"));
  private tail: Promise<unknown> = Promise.resolve();
  private pages: Page[] = [];
  closed = false;
  private closeConfirmed = false;
  constructor(private runner?: CommandRunner) { fs.chmodSync(this.directory, 0o700); }
  private execute(args: string[], input: string | undefined, timeoutMs: number): Promise<any> {
    if (this.runner) return this.runner(args, input, timeoutMs);
    return new Promise((resolve, reject) => {
      const env = { ...process.env, TZ: "Asia/Shanghai", AGENT_BROWSER_DEFAULT_TIMEOUT: String(timeoutMs) };
      // The old workflow owns a new browser, never an inherited CDP/provider/profile target.
      for (const key of ["AGENT_BROWSER_CDP", "AGENT_BROWSER_CDP_HEADERS", "AGENT_BROWSER_AUTO_CONNECT",
        "AGENT_BROWSER_PROVIDER", "AGENT_BROWSER_PROFILE", "AGENT_BROWSER_STATE",
        "AGENT_BROWSER_RESTORE", "AGENT_BROWSER_SESSION_NAME", "AGENT_BROWSER_CAPTURE"]) delete env[key as keyof typeof env];
      const child = spawn(process.env.AGENT_BROWSER_BIN || "agent-browser",
        ["--session", this.session, "--json", ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
      let output = "", error = "", stopped = false;
      const timer = setTimeout(() => { stopped = true; child.kill(); reject(new Error("agent-browser 命令超时；写操作不得盲目重放")); }, timeoutMs);
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", chunk => {
        output += chunk;
        if (output.length > 16 * 1024 * 1024) { stopped = true; child.kill(); clearTimeout(timer); reject(new Error("agent-browser 输出过大")); }
      });
      child.stderr.on("data", chunk => { error = (error + chunk).slice(-8000); });
      child.on("error", err => { clearTimeout(timer); reject(new Error(`无法运行 agent-browser：${err.message}`)); });
      child.on("close", code => {
        clearTimeout(timer); if (stopped) return;
        try {
          const reply = JSON.parse(output);
          if (code !== 0 || reply.success === false) throw new Error(reply.error?.message || reply.error || error || "agent-browser 命令失败");
          resolve(reply.data);
        } catch (err) { reject(err instanceof SyntaxError ? new Error(error || "agent-browser 未返回有效 JSON") : err); }
      });
      child.stdin.on("error", () => {}); child.stdin.end(input);
    });
  }
  command(args: string[], input?: string, timeoutMs = 45000): Promise<any> {
    const deadline = Date.now() + timeoutMs;
    const next = this.tail.then(() => {
      if (this.closed && args[0] !== "close") throw new Error("浏览器会话已关闭");
      // Queueing consumes the same budget; expired writes must never start later.
      return this.execute(args, input, remainingTime(deadline));
    });
    this.tail = next.catch(() => {});
    // Reject promptly even while queued; the queued callback still checks the
    // deadline before executing, so returning a timeout cannot start a late write.
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("agent-browser 命令超时；写操作不得盲目重放")), timeoutMs);
      next.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
    });
  }
  async start(state?: StorageState, headless = true, timeoutMs = 45000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    const args = ["--engine", "chrome", "--headed", String(!headless), "--args", "--lang=zh-CN"];
    if (state) {
      const file = path.join(this.directory, "state.json");
      fs.writeFileSync(file, JSON.stringify(state), { mode: 0o600, flag: "wx" }); args.push("--state", file);
    }
    try {
      await this.command([...args, "open"], undefined, remainingTime(deadline));
      await this.command(["set", "viewport", "1440", "960"], undefined, remainingTime(deadline));
    } catch (error) { await this.close().catch(() => {}); throw error; }
  }
  async newPage(): Promise<Page> { const page = new Page(this); this.pages.push(page); return page; }
  async storageState(timeoutMs = 45000): Promise<StorageState> {
    const file = path.join(this.directory, `export-${randomUUID()}.json`);
    try {
      await this.command(["state", "save", file], undefined, timeoutMs);
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } finally { fs.rmSync(file, { force: true }); }
  }
  async close(): Promise<void> {
    if (this.closeConfirmed) return;
    this.closed = true; for (const page of this.pages) page.dispose();
    try { await this.command(["close"]); this.closeConfirmed = true; }
    finally { fs.rmSync(this.directory, { recursive: true, force: true }); }
  }
}

export class Response {
  constructor(readonly id: string, private record: any) {}
  url(): string { return this.record.url; }
  status(): number { return Number(this.record.status); }
  request() { return { method: () => this.record.method }; }
  async text(): Promise<string> {
    if (typeof this.record.responseBody !== "string") throw new Error("响应正文不可用，不能确认保存");
    return this.record.base64Encoded ? Buffer.from(this.record.responseBody, "base64").toString("utf8") : this.record.responseBody;
  }
  async json(): Promise<any> { return JSON.parse(await this.text()); }
}

export class Page {
  navigationBaseline: Set<string> | undefined;
  private currentUrl = "about:blank";
  private timeout = 45000;
  private deadline?: number;
  private responses = new Map<string, Response>();
  private disposed = false;
  constructor(readonly browser: Browser) {}
  setDefaultTimeout(ms: number): void { this.timeout = ms; }
  setDeadline(deadline?: number): void { this.deadline = deadline; }
  private budget(timeout = this.timeout): number {
    return this.deadline === undefined ? timeout : Math.min(timeout, remainingTime(this.deadline));
  }
  private command(args: string[], input?: string, timeout = this.timeout): Promise<any> {
    return this.browser.command(args, input, this.budget(timeout));
  }
  async goto(url: string, options: { timeout?: number; waitUntil?: string } = {}): Promise<void> {
    const deadline = Date.now() + this.budget(options.timeout);
    // Account responses must belong to this navigation, not a previous login.
    this.navigationBaseline = await this.responseBaseline(remainingTime(deadline)).catch(() => undefined);
    await this.command(["open", "--", url], undefined, remainingTime(deadline));
    if (options.waitUntil) await this.waitForLoadState(options.waitUntil, {timeout: remainingTime(deadline)});
    await this.refreshUrl(remainingTime(deadline));
  }
  url(): string { return this.currentUrl; }
  async refreshUrl(timeout = this.timeout): Promise<void> { this.currentUrl = (await this.command(["get", "url"], undefined, timeout)).url; }
  async title(): Promise<string> { return (await this.command(["get", "title"])).title; }
  async setContent(html: string): Promise<void> { await this.evaluate(value => { document.open(); document.write(value); document.close(); }, html); }
  locator(selector: string): Locator { return new Locator(this, [{ kind: "css", selector }]); }
  getByRole(role: string, options: { name?: string | RegExp } = {}): Locator {
    return new Locator(this, [{ kind: "role", role, match: options.name === undefined ? undefined : match(options.name) }]);
  }
  async evaluate<A, R>(fn: (arg: A) => R | Promise<R>, arg?: A): Promise<Awaited<R>> {
    return this.script<Awaited<R>>(`(${fn.toString()})(${JSON.stringify(arg) ?? "undefined"})`);
  }
  async script<R>(expression: string): Promise<R> {
    const input = `(async () => { const __name = fn => fn; return {value: await (${expression}), href: location.href}; })()`;
    const data = await this.command(["eval", "--stdin"], input);
    this.currentUrl = data.result.href;
    return data.result.value;
  }
  async act(args: string[], timeout = this.timeout): Promise<any> {
    const deadline = Date.now() + this.budget(timeout);
    const result = await this.command(args, undefined, remainingTime(deadline));
    await this.refreshUrl(remainingTime(deadline)); return result;
  }
  async waitForTimeout(ms: number): Promise<void> { await sleep(ms); }
  async waitForLoadState(state: string, options: { timeout?: number } = {}): Promise<void> {
    await this.command(["wait", "--load", state], undefined, options.timeout);
  }
  private async records(timeout = this.timeout): Promise<any[]> {
    return (await this.command(["network", "requests", "--type", "xhr,fetch"], undefined, timeout)).requests || [];
  }
  // Await before editing. Sampling later still includes autosaves during editing.
  async responseBaseline(timeout = this.timeout): Promise<Set<string>> {
    return new Set((await this.records(timeout)).map(record => record.requestId));
  }
  async responsesSince(baseline: Set<string>, filter: (response: Response) => boolean = () => true,
    timeout = this.timeout): Promise<Response[]> {
    const deadline = Date.now() + this.budget(timeout);
    const records = await this.records(remainingTime(deadline));
    const result: Response[] = [];
    for (const record of records) {
      if (this.disposed || this.browser.closed) break;
      const id = record.requestId;
      if (!id || baseline.has(id) || !record.status || !filter(new Response(id, record))) continue;
      const cached = this.responses.get(id);
      if (cached) { result.push(cached); continue; }
      const detail = await this.command(["network", "request", id], undefined, remainingTime(deadline));
      if (typeof detail.responseBody !== "string") continue; // Still loading or unavailable: never assert success.
      const response = new Response(id, detail); this.responses.set(id, response);
      result.push(response);
    }
    return result;
  }
  async waitForResponse(predicate: (response: Response) => boolean | Promise<boolean>,
    options: { timeout?: number; baseline?: Set<string>; filter?: (response: Response) => boolean; signal?: AbortSignal } = {}): Promise<Response> {
    // Queued before the following click: exclude previous uploads/auto-saves.
    const deadline = Date.now() + this.budget(options.timeout);
    const baseline = options.baseline ?? await this.responseBaseline(remainingTime(deadline));
    const checked = new Set<string>();
    while (!this.disposed && !options.signal?.aborted && Date.now() < deadline) {
      const responses = await this.responsesSince(baseline, options.filter, remainingTime(deadline));
      for (const response of responses) {
        if (checked.has(response.id)) continue;
        checked.add(response.id);
        if (await predicate(response)) {
          if (options.signal?.aborted || this.disposed) break;
          await this.refreshUrl(remainingTime(deadline)); return response;
        }
      }
      await sleep(Math.min(100, Math.max(0, deadline - Date.now())));
    }
    throw new Error("未收到本次操作对应的成功响应");
  }
  dispose(): void { this.disposed = true; }
}

export class Locator {
  constructor(readonly page: Page, readonly query: Query) {}
  private next(step: Step): Locator { return new Locator(this.page, [...this.query, step]); }
  getByText(value: string | RegExp, options: { exact?: boolean } = {}): Locator {
    return this.next({ kind: "text", match: match(value, options.exact) });
  }
  first(): Locator { return this.nth(0); }
  nth(index: number): Locator { return this.next({ kind: "index", index }); }
  private expression(): string { return `(${resolveElements.toString()})(${JSON.stringify(this.query)})`; }
  async count(): Promise<number> { return this.page.script(`${this.expression()}.length`); }
  async isVisible(): Promise<boolean> { return this.page.script(`(${visible.toString()})(${this.expression()}[0])`); }
  async evaluate<A, R>(fn: (element: HTMLElement, arg: A) => R | Promise<R>, arg?: A): Promise<Awaited<R>> {
    return this.page.script<Awaited<R>>(`(async () => {
      const elements = ${this.expression()};
      if (elements.length !== 1) throw new Error("控件未找到或匹配不唯一");
      return (${fn.toString()})(elements[0], ${JSON.stringify(arg) ?? "undefined"});
    })()`);
  }
  private async target(): Promise<string> {
    const id = randomUUID();
    await this.evaluate((e, value) => e.setAttribute("data-jacob-ab-target", value), id);
    return `[data-jacob-ab-target="${id}"]`;
  }
  async click(options: { timeout?: number } = {}): Promise<void> {
    const selector = await this.target();
    // Native actionability checks stay enabled; do not bypass a covered save button.
    await this.page.act(["click", "--", selector], options.timeout);
  }
  async fill(value: string, options: { timeout?: number } = {}): Promise<void> {
    if (Buffer.byteLength(value) >= 60000) throw new Error("标题输入过长；即刻正文超过单次 CLI 输入预算，停止而不截断");
    await this.page.act(["fill", await this.target(), "--", value], options.timeout);
  }
  async setInputFiles(file: string): Promise<void> { await this.page.act(["upload", "--", await this.target(), path.resolve(file)]); }
  async screenshot(file: string): Promise<void> {
    await this.page.act(["screenshot", await this.target(), path.resolve(file)]);
  }
}

export async function createBrowser(state?: StorageState, headless = true, runner?: CommandRunner, timeoutMs = 45000): Promise<{ browser: Browser; context: Browser }> {
  const browser = new Browser(runner);
  await browser.start(state, headless, timeoutMs);
  return { browser, context: browser };
}
