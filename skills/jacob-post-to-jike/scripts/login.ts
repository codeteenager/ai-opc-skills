import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createBrowser, type Page, type StorageState } from "./agent-browser.js";
import { FOLLOWING, PROFILE, saveState } from "./common.js";

export async function checkBlocked(page: Page): Promise<void> {
  const blocked = await page.evaluate(() => Array.from(document.querySelectorAll('[role="alert"],[role="dialog"]'))
    .some(e => /操作过于频繁|安全验证|访问受限|验证码|captcha/i.test(e.textContent || "")));
  if (blocked) throw new Error("即刻访问限制或验证码，停止自动操作，不绕过");
}
export async function currentAccount(page: Page): Promise<string | undefined> {
  await checkBlocked(page);
  if (!page.navigationBaseline) return undefined;
  const responses = await page.responsesSince(page.navigationBaseline, r => {
    try { const url = new URL(r.url()); return r.request().method() === "GET" && url.pathname === PROFILE && !url.searchParams.has("username"); }
    catch { return false; }
  });
  for (const response of responses.reverse()) {
    if ([403, 429].includes(response.status())) throw new Error("当前账号访问受限，停止自动操作");
    if (response.status() !== 200) continue;
    try {
      const body = await response.json();
      if (typeof body?.user?.username === "string" && body.user.username) return body.user.username;
    } catch { /* An incomplete/unavailable response is not authentication. */ }
  }
  return undefined;
}
export async function waitForAccount(page: Page, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  page.setDeadline(deadline);
  try {
    while (Date.now() < deadline) {
      const account = await currentAccount(page);
      if (account) return account;
      await page.waitForTimeout(200);
    }
  } finally { page.setDeadline(); }
  throw new Error("未能从本次导航的当前账号响应核实身份");
}
export async function ensureLogin(page: Page, options: {
  timeoutMs: number; loginTimeoutMs: number; account?: string;
  stateFile: string; before?: Buffer; following?: string;
}): Promise<{ account: string; state: StorageState }> {
  page.setDefaultTimeout(options.timeoutMs);
  await page.goto(options.following || FOLLOWING);
  const deadline = Date.now() + options.loginTimeoutMs;
  page.setDeadline(deadline);
  let previous = "", versions = 0;
  const qrs: string[] = [];
  let account: string | undefined;
  try {
    while (Date.now() < deadline) {
      account = await currentAccount(page);
      if (account) break;
      // Current login page: QR is a canvas, not a downloadable image.
      const qr = await page.evaluate(() => {
        const nodes = Array.from(document.querySelectorAll<HTMLCanvasElement>('canvas[role="img"][class*="_qrCode_"]'))
          .filter(e => e.getClientRects().length > 0 && e.width > 0);
        return nodes.length === 1 ? nodes[0].toDataURL() : undefined;
      });
      if (qr) {
        const hash = createHash("sha256").update(qr).digest("hex");
        if (hash !== previous) {
          if (++versions > 4) throw new Error("二维码更新次数超过上限，停止等待");
          const file = path.join(page.browser.directory, `jike-login-qr-${versions}.png`);
          await page.locator('canvas[role="img"][class*="_qrCode_"]').screenshot(file);
          fs.chmodSync(file, 0o600); qrs.push(file); previous = hash;
          console.error(JSON.stringify({ event: "qr-ready", qrPath: file, deadline, refreshed: versions > 1 }));
        }
      }
      await page.waitForTimeout(300);
    }
    if (!account) throw new Error("扫码等待超时；没有确认登录");
    if (options.account && account !== options.account) throw new Error("当前账号与 --account 不符，不发布、不覆盖登录态");
    page.setDeadline();
    const state = await page.browser.storageState(options.timeoutMs);
    const reader = await createBrowser(state, true, undefined, options.timeoutMs);
    try {
      const fresh = await reader.context.newPage();
      fresh.setDefaultTimeout(options.timeoutMs);
      await fresh.goto(options.following || FOLLOWING);
      if (await waitForAccount(fresh, options.timeoutMs) !== account) throw new Error("新会话未确认同一账号，不保存登录态");
    } finally { await reader.browser.close(); }
    saveState(options.stateFile, state, options.before);
    return { account, state };
  } finally {
    page.setDeadline();
    for (const file of qrs) fs.rmSync(file, { force: true });
  }
}
