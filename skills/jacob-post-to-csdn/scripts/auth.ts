import fs from "node:fs";
import type { Cookie, BrowserContext, BrowserContextOptions } from "playwright";
import { chromium } from "playwright";
import type { AuthFileRef } from "./types.js";
type StorageState = Exclude<BrowserContextOptions["storageState"], string | undefined>;
export function normalizeCookie(value: unknown): Cookie {
  if (!value || typeof value !== "object") throw new Error("Cookie 格式错误");
  const c = value as Record<string, unknown>;
  if (typeof c.name !== "string" || typeof c.value !== "string" || typeof c.domain !== "string") throw new Error("Cookie 缺少 name / value / domain");
  const site = String(c.sameSite ?? "Lax").toLowerCase();
  const sameSite = site === "none" || site === "no_restriction" ? "None" : site === "strict" ? "Strict" : "Lax";
  return { name: c.name, value: c.value, domain: c.domain, path: typeof c.path === "string" ? c.path : "/",
    expires: typeof c.expires === "number" ? c.expires : typeof c.expirationDate === "number" ? c.expirationDate : -1,
    httpOnly: Boolean(c.httpOnly), secure: Boolean(c.secure), sameSite };
}
export function loadAuthState(auth: AuthFileRef): StorageState {
  const parsed: unknown = JSON.parse(fs.readFileSync(auth.path, "utf8"));
  if (auth.kind === "cookie") {
    if (!Array.isArray(parsed) || !parsed.length) throw new Error("Cookie JSON 必须是非空数组");
    return { cookies: parsed.map(normalizeCookie), origins: [] };
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as StorageState).cookies)) throw new Error("登录态必须含 cookies 数组");
  const state = parsed as StorageState;
  return { cookies: state.cookies.map(normalizeCookie), origins: state.origins ?? [] };
}
export async function createContext(auth: AuthFileRef, headless: boolean): Promise<{ browser: Awaited<ReturnType<typeof chromium.launch>>; context: BrowserContext }> {
  const storageState = loadAuthState(auth); // Validate before launching a browser.
  const browser = await chromium.launch({ headless });
  try {
    const context = await browser.newContext({ storageState, locale: "zh-CN", timezoneId: "Asia/Shanghai", viewport: { width: 1440, height: 960 } });
    return { browser, context };
  } catch (error) { await browser.close(); throw error; }
}
