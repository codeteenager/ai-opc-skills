import { createBrowser } from "./agent-browser.js";
async function main() {
  if (process.argv.length > 2) {
    if (process.argv.slice(2).every(arg => ["--help", "-h"].includes(arg))) { console.log("check-environment.ts：只启动本地 agent-browser，不访问平台、不读取登录态。"); return; }
    throw new Error("不支持该参数");
  }
  const { browser } = await createBrowser(undefined, true);
  try { const page = await browser.newPage(); await page.setContent("<title>local-check</title>"); if (await page.title() !== "local-check") throw new Error("本地浏览器检查失败"); console.log("[OK] agent-browser 本地检查通过"); }
  finally { await browser.close(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); console.error("请检查 agent-browser --version；缺少受控浏览器时运行 agent-browser install，系统依赖按官方提示处理。"); process.exitCode = 1; });
