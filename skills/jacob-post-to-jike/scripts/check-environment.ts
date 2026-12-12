import { createBrowser } from "./agent-browser.js";

async function main() {
  if (process.argv.length > 2) throw new Error("环境检查不接受参数");
  const session = await createBrowser(undefined, true);
  try {
    const page = await session.context.newPage();
    await page.setContent("<title>jike-local-check</title>");
    if (await page.title() !== "jike-local-check") throw new Error("本地环境检查失败");
    console.log("[OK] agent-browser 无头检查通过；未访问即刻");
  } finally { await session.browser.close(); }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
