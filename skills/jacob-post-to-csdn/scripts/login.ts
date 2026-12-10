import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { createBrowser, type Browser, type Page, type StorageState } from "./agent-browser.js";
import { configDirs, CREATOR_HOME_URL, LOGIN_URL } from "./common.js";
import type { AuthFileRef } from "./types.js";

export type LoginStatus = { status: "authenticated" | "unauthenticated" | "unknown" | "blocked"; userId?: string; message?: string };
export interface LoginProgress { event: "login-progress"; status: "expired" | "scanned" | "confirmed" | "closed"; qrPath?: string }
export interface LoginOptions {
  timeoutMs: number; loginTimeoutMs?: number; qrOutputPath?: string;
  onQr?: (event: { event: "qr-ready"; qrPath: string; waitDeadline: string; refreshed: boolean }) => void;
  onProgress?: (event: LoginProgress) => void;
}
export const DEFAULT_LOGIN_TIMEOUT = 180000;

// Official toolbar's read-only current-account endpoint; never infer login from cookies/page headings.
export async function inspectLogin(page: Page): Promise<LoginStatus> {
  const status: LoginStatus & { needsAccountIdentity?: boolean } = await page.evaluate(async () => {
    if (location.hostname !== "csdn.net" && !location.hostname.endsWith(".csdn.net")) return { status: "unknown", message: "页面不在 CSDN 域名，不能确认登录" };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch("https://g-api.csdn.net/community/toolbar-api/v1/get-user-info", {
        credentials: "include", signal: controller.signal, cache: "no-store",
      });
      if (response.status === 403 || response.status === 429) return { status: "blocked", message: "登录检查受到平台限制，请人工处理后再试" };
      if (response.status === 401) return { status: "unauthenticated" };
      if (!response.ok) return { status: "unknown", message: "登录检查接口暂不可用" };
      const payload = await response.json();
      // userName is the account's unique blog handle, not the editable nickName.
      const name = payload?.data?.userName;
      if (payload?.code === 200 && typeof name === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(name)) {
        return { status: "authenticated", userId: name };
      }
      if (payload?.code === 40001 || payload?.code === 401) return { status: "unauthenticated" };
      if (payload?.code === 200 && payload.data && typeof payload.data === "object") {
        return { status: "unknown", needsAccountIdentity: true };
      }
      return { status: "unknown", message: "未取得明确的当前账号身份，不能确认登录" };
    } catch { return { status: "unknown", message: "登录检查网络错误或超时" }; }
    finally { clearTimeout(timer); }
  });
  if (!status.needsAccountIdentity) return status;
  // The toolbar profile omits userName on current CSDN. Read the signed request
  // already made by the creator UI; never copy signatures or replay that request.
  if (!page.navigationBaseline) return { status: "unknown", message: "当前导航的账号响应基线不可用" };
  const responses = await page.responsesSince(page.navigationBaseline, response => {
    try {
      const url = new URL(response.url());
      return response.request().method() === "GET" && url.protocol === "https:"
        && url.hostname === "bizapi.csdn.net" && !url.port
        && url.pathname === "/blog-console-api/v1/user/info" && !url.search;
    } catch { return false; }
  }).catch(() => []);
  const latest = responses.at(-1);
  const payload = latest ? await latest.json().catch(() => null) : null;
  const username = payload?.data?.username;
  if (latest?.status() === 200 && payload?.code === 200
    && typeof username === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(username)) {
    return { status: "authenticated", userId: username };
  }
  return { status: "unknown", message: "尚未取得本次导航的当前账号身份，不能确认登录" };
}
async function stableStatus(page: Page, timeoutMs: number): Promise<LoginStatus> {
  const deadline = Date.now() + timeoutMs;
  let status: LoginStatus = { status: "unknown" };
  do {
    status = await inspectLogin(page);
    if (status.status !== "unknown") return status;
    await page.waitForTimeout(500);
  } while (Date.now() < deadline);
  return status;
}

// CSDN embeds login in an iframe on mp; use its official standalone login page in the SAME session.
export async function findLoginQr(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    if (location.hostname !== "passport.csdn.net" || !/^\/(?:login|account\/login)/.test(location.pathname)) return null;
    const visible = (e: Element) => {
      const style = getComputedStyle(e);
      return style.display !== "none" && style.visibility !== "hidden" && e.getClientRects().length > 0;
    };
    for (const root of Array.from(document.querySelectorAll(".public-code, .app-code"))) {
      if (!visible(root)) continue;
      const image = root.querySelector<HTMLImageElement>(":scope > img, .app-code-wrap img");
      const canvas = root.querySelector<HTMLCanvasElement>(".app-code-wrap canvas");
      if (!(image && visible(image) && image.complete && image.naturalWidth >= 100) && !(canvas && visible(canvas) && canvas.width >= 100)) continue;
      document.querySelectorAll("[data-jacob-login-qr]").forEach(old => old.removeAttribute("data-jacob-login-qr"));
      root.setAttribute("data-jacob-login-qr", "true");
      return "[data-jacob-login-qr='true']";
    }
    return null;
  });
}
export async function readLoginQrState(page: Page): Promise<{
  status: "ready" | "expired" | "scanned" | "blocked" | "unavailable"; fingerprint?: string;
}> {
  return page.evaluate(() => {
    if (location.hostname !== "passport.csdn.net") return { status: "unavailable" };
    const visible = (e: Element) => {
      const style = getComputedStyle(e);
      return style.display !== "none" && style.visibility !== "hidden" && e.getClientRects().length > 0;
    };
    const pageText = document.body.innerText;
    if (/人机验证|滑动验证|访问受限|请完成安全验证/.test(pageText)) return { status: "blocked" };
    const root = Array.from(document.querySelectorAll(".public-code, .app-code")).find(visible);
    if (!root) return { status: "unavailable" };
    const text = [root, ...Array.from(root.querySelectorAll("*"))].filter(visible)
      .map(e => Array.from(e.childNodes).filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent || "").join(""))
      .join("").replace(/\s+/g, "");
    if (/二维码(?:已)?(?:失效|过期)|二维码有效期已过/.test(text)) return { status: "expired" };
    if (/扫码成功|扫描成功|请在.*确认|等待.*确认/.test(text)) return { status: "scanned" };
    const image = root.querySelector<HTMLImageElement>(":scope > img, .app-code-wrap img");
    if (image && visible(image) && image.complete && image.naturalWidth >= 100) return { status: "ready", fingerprint: image.currentSrc || image.src };
    const canvas = root.querySelector<HTMLCanvasElement>(".app-code-wrap canvas");
    try { if (canvas && visible(canvas) && canvas.width >= 100) return { status: "ready", fingerprint: canvas.toDataURL() }; } catch { /* No proof of new QR. */ }
    return { status: "unavailable" };
  });
}
async function openQrLogin(page: Page, timeoutMs: number): Promise<string> {
  if (new URL(page.url()).hostname !== "passport.csdn.net") await page.goto(LOGIN_URL, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  const deadline = Date.now() + timeoutMs;
  do {
    const qr = await findLoginQr(page);
    if (qr) return qr;
    if ((await readLoginQrState(page)).status === "blocked") throw new Error("登录遇到平台安全验证，停止操作，不绕过验证码");
    await page.waitForTimeout(250);
  } while (Date.now() < deadline);
  throw new Error("平台未提供可识别的登录二维码，未生成或伪造二维码");
}

export async function ensureAuthenticated(page: Page, options: LoginOptions): Promise<{ userId: string; loginPerformed: boolean }> {
  const initial = await stableStatus(page, Math.min(options.timeoutMs, 10_000));
  if (initial.status === "authenticated") return { userId: initial.userId!, loginPerformed: false };
  if (initial.status !== "unauthenticated") throw new Error(initial.message || "不能确认登录状态，停止操作");
  const deadline = Date.now() + (options.loginTimeoutMs ?? DEFAULT_LOGIN_TIMEOUT);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "jacob-csdn-qr-"));
  fs.chmodSync(directory, 0o700);
  const basePath = options.qrOutputPath ? path.resolve(options.qrOutputPath) : path.join(directory, "login.png");
  if (fs.existsSync(basePath)) {
    fs.rmSync(directory, { recursive: true, force: true });
    throw new Error("二维码输出文件已存在，请指定新路径，避免覆盖文章或凭证");
  }
  const files: string[] = [];
  let qrPath = "", fingerprint = "", scanned = false;
  let refreshes = 0;
  const completed = (userId: string) => {
    options.onProgress?.({ event: "login-progress", status: "confirmed" });
    return { userId, loginPerformed: true };
  };
  async function capture(refreshed: boolean): Promise<string | undefined> {
    const selector = await openQrLogin(page, Math.min(options.timeoutMs, Math.max(1, deadline - Date.now())));
    const readyDeadline = Math.min(deadline, Date.now() + options.timeoutMs);
    do {
      // A refresh can replace the entire QR DOM node. Rediscover before sampling.
      await findLoginQr(page);
      const state = await readLoginQrState(page);
      if (state.status === "blocked") throw new Error("登录遇到平台安全验证，停止操作");
      if (state.status === "scanned" || state.status === "unavailable") {
        if (state.status === "scanned" && !scanned) {
          scanned = true;
          options.onProgress?.({ event: "login-progress", status: "scanned", qrPath: qrPath || undefined });
        }
        const identity = await inspectLogin(page);
        if (identity.status === "authenticated") return identity.userId!;
        if (identity.status === "blocked") throw new Error(identity.message);
      }
      if (state.status === "ready" && state.fingerprint && state.fingerprint !== fingerprint) {
        const privateFile = path.join(directory, `capture-${randomUUID()}.png`);
        try {
          await page.locator(selector).screenshot(privateFile);
          const after = await readLoginQrState(page);
          if (after.status !== "ready" || after.fingerprint !== state.fingerprint) continue;
          fs.chmodSync(privateFile, 0o600);
          const parsed = path.parse(basePath);
          const nextPath = files.length === 0 ? basePath : path.join(parsed.dir, `${parsed.name}-${files.length + 1}${parsed.ext || ".png"}`);
          fs.mkdirSync(path.dirname(nextPath), { recursive: true, mode: 0o700 });
          // Each generation is a NEW file; never overwrite a displayed image.
          fs.writeFileSync(nextPath, fs.readFileSync(privateFile), { mode: 0o600, flag: "wx" });
          files.push(nextPath);
          qrPath = nextPath; fingerprint = state.fingerprint; scanned = false;
          options.onQr?.({ event: "qr-ready", qrPath, waitDeadline: new Date(deadline).toISOString(), refreshed });
          return;
        } finally { fs.rmSync(privateFile, { force: true }); }
      }
      await page.waitForTimeout(Math.min(250, Math.max(1, readyDeadline - Date.now())));
    } while (Date.now() < readyDeadline);
    throw new Error(refreshed ? "刷新后未取得可确认的新二维码；停止登录，不重复点击刷新" : "未取得就绪的登录二维码");
  }
  try {
    const capturedLogin = await capture(false);
    if (capturedLogin) return completed(capturedLogin);
    while (Date.now() < deadline) {
      const status = await inspectLogin(page);
      if (status.status === "authenticated") {
        return completed(status.userId!);
      }
      if (status.status === "blocked") throw new Error(status.message);
      await findLoginQr(page);
      const qr = await readLoginQrState(page);
      if (qr.status === "blocked") throw new Error("登录遇到平台安全验证，停止操作");
      if (qr.status === "scanned" && !scanned) {
        scanned = true;
        options.onProgress?.({ event: "login-progress", status: "scanned", qrPath });
      }
      if (qr.status === "expired") {
        options.onProgress?.({ event: "login-progress", status: "expired", qrPath });
        if (refreshes >= 3) throw new Error("二维码多次过期，停止登录；请重新发起");
        const refresh = page.locator(".public-code, .app-code").getByText(/点击重试|刷新|重新获取/).first();
        if (!await refresh.isVisible()) throw new Error("二维码已过期，但未找到安全的刷新控件");
        await refresh.click();
        const refreshedLogin = await capture(true);
        if (refreshedLogin) return completed(refreshedLogin);
        refreshes++;
      } else if (qr.status === "ready" && qr.fingerprint && qr.fingerprint !== fingerprint) {
        // Platform-initiated QR rotation also needs a new image, not a stale path.
        if (refreshes >= 3) throw new Error("二维码多次更新，停止登录；请重新发起");
        const rotatedLogin = await capture(true);
        if (rotatedLogin) return completed(rotatedLogin);
        refreshes++;
      }
      await page.waitForTimeout(1000);
    }
    throw new Error("扫码登录等待超时；未确认登录，不保存凭证或提交草稿");
  } finally {
    // QR is a short-lived login capability, not a durable asset.
    for (const file of files) fs.rmSync(file, { force: true });
    fs.rmSync(directory, { recursive: true, force: true });
    options.onProgress?.({ event: "login-progress", status: "closed" });
  }
}

export function stateOutputPath(auth?: AuthFileRef): string {
  return auth?.kind === "storage-state" ? auth.path : path.join(configDirs()[0], "storageState.json");
}
export function fileFingerprint(file: string): string | undefined {
  if (!fs.existsSync(file)) return undefined;
  if (fs.lstatSync(file).isSymbolicLink() || !fs.statSync(file).isFile()) throw new Error("登录态输出不能是符号链接或非普通文件");
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
export function writeStateAtomic(file: string, state: StorageState, expected: string | undefined): void {
  if (fileFingerprint(file) !== expected) throw new Error("登录态文件已被其他流程修改，停止覆盖");
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = path.join(path.dirname(file), `.state-${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(state, null, 2), { mode: 0o600, flag: "wx" });
    if (fileFingerprint(file) !== expected) throw new Error("登录态文件发生变化，停止覆盖");
    if (expected === undefined) { fs.linkSync(temporary, file); }
    else fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
}
export async function saveVerifiedState(context: Browser, userId: string, output: string, expected: string | undefined, timeoutMs: number): Promise<void> {
  if (context.closed) throw new Error("登录已取消，未保存状态");
  const state = await context.storageState(timeoutMs);
  const verification = await createBrowser(state, true, undefined, timeoutMs);
  try {
    const page = await verification.context.newPage();
    page.setDefaultTimeout(timeoutMs);
    await page.goto(CREATOR_HOME_URL, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    const status = await stableStatus(page, Math.min(timeoutMs, 10_000));
    if (status.status !== "authenticated" || status.userId !== userId) {
      throw new Error("导出的登录态不能在新的无头 session 中验证同一账号，未保存");
    }
    if (context.closed) throw new Error("登录已取消，未保存状态");
    writeStateAtomic(path.resolve(output), state, expected);
  } finally { await verification.browser.close(); }
}
export function watchLoginSignals(browser: Browser): () => void {
  const stop = () => { void browser.close().catch(() => {}); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  return () => {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  };
}
export function emitQr(event: { event: "qr-ready"; qrPath: string; waitDeadline: string; refreshed: boolean }): void {
  // stderr progress leaves stdout's final result JSON backward compatible.
  console.error(JSON.stringify({ ...event, message: "请用微信扫一扫扫描 CSDN 登录二维码，并在手机上确认" }));
}
export function emitLoginProgress(event: LoginProgress): void { console.error(JSON.stringify(event)); }
