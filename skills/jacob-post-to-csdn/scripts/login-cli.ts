import fs from "node:fs";
import path from "node:path";
import { createContext } from "./auth.js";
import { CREATOR_HOME_URL, findAuthFile, positiveTimeout } from "./common.js";
import { DEFAULT_LOGIN_TIMEOUT, emitQr, emitLoginProgress, ensureAuthenticated, fileFingerprint, saveVerifiedState, stateOutputPath, watchLoginSignals } from "./login.js";

export function parseLoginArgs(args: string[]) {
  const options = { state: undefined as string | undefined, cookie: undefined as string | undefined,
    output: undefined as string | undefined, qrOutputPath: undefined as string | undefined,
    timeoutMs: 45000, loginTimeoutMs: DEFAULT_LOGIN_TIMEOUT, overwrite: false };
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === "--overwrite") { options.overwrite = true; continue; }
    if (!["--state", "--cookie", "--output", "--qr-output", "--timeout", "--login-timeout"].includes(flag)) {
      throw new Error(`未知参数: ${flag}；登录始终使用无头浏览器`);
    }
    const value = args[++i];
    if (!value || value.startsWith("--")) throw new Error(`${flag} 缺少值`);
    if (flag === "--state") options.state = value;
    if (flag === "--cookie") options.cookie = value;
    if (flag === "--output") options.output = path.resolve(value);
    if (flag === "--qr-output") options.qrOutputPath = path.resolve(value);
    if (flag === "--timeout") options.timeoutMs = positiveTimeout(value);
    if (flag === "--login-timeout") options.loginTimeoutMs = positiveTimeout(value);
  }
  if (options.state && options.cookie) throw new Error("--cookie 与 --state 不能同时使用");
  return options;
}
export async function runLoginCli(exportOnly = false): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(`${exportOnly ? "export-storage-state.ts" : "ensure-login.ts"} [--state state.json | --cookie cookies.json]
  [--output state.json] [--overwrite] [--qr-output login.png]
  [--timeout 45000] [--login-timeout 180000]
无头浏览器先检查登录；未登录时 stderr 输出 qr-ready 事件并等待扫码，成功后验证并保存登录态。`);
    return;
  }
  const options = parseLoginArgs(args);
  const auth = findAuthFile(options.cookie, options.state);
  const output = options.output || stateOutputPath(auth);
  const expected = fileFingerprint(output);
  if (expected !== undefined && !options.overwrite && (exportOnly || options.output !== undefined)) {
    throw new Error("登录态输出文件已存在，明确替换时使用 --overwrite");
  }
  if (options.qrOutputPath && fs.existsSync(options.qrOutputPath)) throw new Error("二维码输出文件已存在");
  const { browser, context } = await createContext(auth, true, options.timeoutMs);
  const unwatch = watchLoginSignals(browser);
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(options.timeoutMs);
    await page.goto(CREATOR_HOME_URL, { waitUntil: "domcontentloaded", timeout: options.timeoutMs });
    const login = await ensureAuthenticated(page, { ...options, onQr: emitQr, onProgress: emitLoginProgress });
    const shouldSave = login.loginPerformed || exportOnly || !!options.output || auth?.kind !== "storage-state";
    if (shouldSave) await saveVerifiedState(context, login.userId, output, expected, options.timeoutMs);
    console.log(JSON.stringify({ success: true, loggedIn: true, loginPerformed: login.loginPerformed,
      statePath: output, stateSaved: shouldSave,
      message: shouldSave ? "登录态已在新的无头 session 中验证并保存；未提交文章" : "已有登录态有效，已复用，未重复导出或提交文章" }));
  } finally { unwatch(); await browser.close(); }
}
