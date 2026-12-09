import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { chromium } from "playwright";
import { configDirs, CREATOR_HOME_URL } from "./common.js";
async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) { console.log("export-storage-state.ts [--output ./storageState.json] [--overwrite]\n打开独立浏览器，由用户手动登录并按 Enter 保存登录态。"); return; }
  let output = path.join(configDirs()[0], "storageState.json"); let overwrite = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--overwrite") { overwrite = true; continue; }
    if (args[i] !== "--output" || !args[i + 1] || args[i + 1].startsWith("--")) throw new Error(`无效参数: ${args[i]}`);
    output = path.resolve(args[++i]);
  }
  if (!process.stdin.isTTY) throw new Error("请在交互终端运行登录态导出，不能代替用户完成登录");
  if (fs.existsSync(output) && !overwrite) throw new Error("登录态文件已存在；确认替换后使用 --overwrite");
  fs.mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 });
  const browser = await chromium.launch({ headless: false });
  try {
    const context = await browser.newContext({ locale: "zh-CN", timezoneId: "Asia/Shanghai" });
    const page = await context.newPage();
    await page.goto(CREATOR_HOME_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    console.log("请在浏览器中自行登录并确认进入创作者中心，然后回到终端按 Enter。不要在聊天中提供密码或 Cookie。");
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try { await rl.question(""); } finally { rl.close(); }
    if (/passport|login/i.test(page.url())) throw new Error("仍在登录页，未保存登录态");
    const state = await context.storageState();
    if (!state.cookies.length) throw new Error("未取得 Cookie，未保存登录态");
    fs.writeFileSync(output, JSON.stringify(state, null, 2), { mode: 0o600, flag: overwrite ? "w" : "wx" });
    fs.chmodSync(output, 0o600);
    console.log(`已保存登录态: ${output}；请运行 check-login.ts 检查。`);
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
