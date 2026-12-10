import { createContext } from "./auth.js";
import { CREATOR_HOME_URL, findAuthFile, positiveTimeout } from "./common.js";
import { inspectLogin } from "./login.js";
async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) { console.log("check-login.ts [--state state.json | --cookie cookies.json] [--headful] [--timeout 45000]"); return; }
  let state: string | undefined; let cookie: string | undefined; let headless = true; let timeout = 45000;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--headful") { headless = false; continue; }
    if (!["--state", "--cookie", "--timeout"].includes(arg)) throw new Error(`未知参数: ${arg}`);
    const value = args[++i]; if (!value || value.startsWith("--")) throw new Error(`${arg} 缺少值`);
    if (arg === "--state") state = value; else if (arg === "--cookie") cookie = value; else timeout = positiveTimeout(value);
  }
  const { browser, context } = await createContext(findAuthFile(cookie, state), headless, timeout);
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    await page.goto(CREATOR_HOME_URL, { waitUntil: "domcontentloaded", timeout });
    const deadline = Date.now() + Math.min(timeout, 10000);
    let status;
    do {
      status = await inspectLogin(page);
      if (status.status !== "unknown") break;
      await page.waitForTimeout(500);
    } while (Date.now() < deadline);
    if (status.status === "unauthenticated") {
      process.exitCode = 2; console.log(JSON.stringify({ success: false, status: status.status, finalUrl: page.url(), message: "未登录，请运行 ensure-login.ts 获取扫码二维码" })); return;
    }
    if (status.status !== "authenticated") throw new Error(status.message || "不能确认登录");
    console.log(JSON.stringify({ success: true, status: status.status, finalUrl: page.url(), message: "当前账号已登录；未保存或发布文章" }));
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
