import { chromium } from "playwright";
async function main() {
  if (process.argv.length > 2) {
    if (process.argv.slice(2).every(arg => ["--help", "-h"].includes(arg))) { console.log("check-environment.ts：只启动本地 Chromium，不访问平台、不读取登录态。"); return; }
    throw new Error("不支持该参数");
  }
  const browser = await chromium.launch({ headless: true });
  try { const page = await browser.newPage(); await page.setContent("<title>local-check</title>"); if (await page.title() !== "local-check") throw new Error("本地浏览器检查失败"); console.log("[OK] Chromium 本地检查通过"); }
  finally { await browser.close(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); console.error("可在 scripts 目录运行 npx playwright install chromium；Linux 缺少系统库时参阅 Playwright 安装提示。"); process.exitCode = 1; });
