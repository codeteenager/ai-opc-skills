import fs from "node:fs";
import path from "node:path";
import { createBrowser } from "./agent-browser.js";
import { directExecution, fingerprint, loadState, parseArgs, prepareOutput, readContent, statePath } from "./common.js";
import { ensureLogin } from "./login.js";
import { publishInPage, type Result } from "./jike-publisher.js";

export function report(result: Result, output?: string): number {
  let warning: string | undefined;
  if (output) {
    try { fs.writeFileSync(output, JSON.stringify(result, null, 2), { mode: 0o600, flag: "wx" }); }
    catch { warning = "结果文件写入失败；以 stdout 为准，不因此重发"; }
  }
  console.log(JSON.stringify(warning ? { ...result, warnings: [...(result.warnings || []), warning] } : result, null, 2));
  return warning ? 1 : result.success ? 0 : 2;
}
export async function run(args: string[]): Promise<void> {
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.log("post.ts --file post.txt (--dry-run | --publish --account <username>) [--state file] [--output new.json] [--timeout 45000] [--login-timeout 180000]\n仅纯文本；--publish 必须有用户对账号和原文的授权；不重试发送。"); return;
  }
  const options = parseArgs(args);
  const content = readContent(options.file!);
  if (options.dryRun) { console.log(JSON.stringify({ mode: "dry-run", content, bytes: Buffer.byteLength(content) }, null, 2)); return; }
  const stateFile = statePath(options.state);
  const output = options.output ? prepareOutput(options.output) : undefined;
  if (output && [path.resolve(options.file!), stateFile].includes(output)) throw new Error("结果不能覆盖原文或登录态");
  const before = fingerprint(stateFile);
  const state = loadState(stateFile, !!options.state);
  const session = await createBrowser(state, true, undefined, options.timeoutMs);
  let result: Result | undefined;
  try {
    const page = await session.context.newPage();
    await ensureLogin(page, { ...options, stateFile, before });
    result = await publishInPage(page, content, options.account!, options.timeoutMs);
  } finally {
    try { await session.browser.close(); }
    catch { if (result) (result.warnings ||= []).push("本次独立 session 关闭未确认；不要据此重新发送"); else throw new Error("浏览器关闭未确认"); }
  }
  process.exitCode = report(result!, output);
}
if (directExecution(import.meta.url)) run(process.argv.slice(2)).catch(e => { console.error(e.message); process.exitCode = 1; });
