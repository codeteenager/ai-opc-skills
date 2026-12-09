import { createContext } from "./auth.js";
import { CREATOR_HOME_URL, resolveAuthFile, positiveTimeout } from "./common.js";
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
  const { browser, context } = await createContext(resolveAuthFile(cookie, state), headless);
  try {
    const page = await context.newPage();
    await page.goto(CREATOR_HOME_URL, { waitUntil: "domcontentloaded", timeout });
    await page.waitForTimeout(2000);
    const body = await page.locator("body").innerText({ timeout });
    if (/passport|login/i.test(page.url()) || /扫码登录|验证码登录|注册登录|扫一扫，快速登录/.test(body)) {
      process.exitCode = 2; console.log(JSON.stringify({ success: false, message: "需要重新登录", finalUrl: page.url() })); return;
    }
    if (!/创作者中心|创作中心|内容管理|文章管理|数据中心/.test(body)) throw new Error("页面可访问但未能确认登录，请用 --headful 人工检查");
    console.log(JSON.stringify({ success: true, message: "创作者页面可访问；未保存或发布文章", finalUrl: page.url() }));
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
