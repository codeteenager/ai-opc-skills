import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSkillConfig, parsePostCliArgs, printPostUsage, readArticleInput, findAuthFile, metadataWarnings } from "./common.js";
import { inspectImages } from "./images.js";
import { stateOutputPath } from "./login.js";
import type { PublishRequest, PublishResult } from "./types.js";

export function prepareResultOutput(file: string): string {
  const output = path.resolve(file);
  // lstat also rejects dangling symlinks. Do not create/truncate the result here.
  try {
    fs.lstatSync(output);
    throw new Error("结果文件已存在，请使用新路径，避免覆盖文章或凭证。");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  fs.mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 });
  fs.accessSync(path.dirname(output), fs.constants.W_OK);
  return output;
}

export function reportResult(result: PublishResult, output?: string): number {
  let outputError: string | undefined;
  if (output) {
    try {
      fs.writeFileSync(output, JSON.stringify(result, null, 2), { mode: 0o600, flag: "wx" });
    } catch (error) {
      outputError = `结果文件写入失败：${error instanceof Error ? error.message : String(error)}；草稿状态以 stdout JSON 为准，不要因此重新提交文章。`;
      console.error(outputError);
    }
  }
  // File IO must never hide a completed platform operation or its draft ID.
  console.log(JSON.stringify(outputError
    ? { ...result, warnings: [...(result.warnings || []), outputError] } : result, null, 2));
  return outputError ? 1 : result.success ? 0 : 2;
}

export async function runPostCli(args: string[], publisher?: (request: PublishRequest) => Promise<PublishResult>): Promise<void> {
  if (args.includes("--help") || args.includes("-h")) { printPostUsage(); return; }
  const config = loadSkillConfig();
  const options = parsePostCliArgs(args, config);
  const article = readArticleInput(options.filePath, options, config);
  if (options.dryRun) {
    const images = inspectImages(article.body, path.dirname(article.filePath));
    console.log(JSON.stringify({ mode: "dry-run", platform: "csdn", article, images,
      warnings: [...metadataWarnings(article), ...images.filter(image => image.warning).map(image => `${image.url}: ${image.warning}`)] }, null, 2));
    return;
  }
  const output = options.outputPath ? prepareResultOutput(options.outputPath) : undefined;
  const authFile = findAuthFile(options.cookiePath, options.statePath);
  if (output === path.resolve(stateOutputPath(authFile))) throw new Error("结果输出不能与登录态保存路径相同");
  const saveDraft = publisher ?? (await import("./csdn-publisher.js")).publishArticle;
  const result = await saveDraft({ article, authFile, headless: options.headless, timeoutMs: options.timeoutMs,
    loginTimeoutMs: options.loginTimeoutMs, qrOutputPath: options.qrOutputPath });
  process.exitCode = reportResult(result, output);
}
function isDirectExecution(): boolean {
  try {
    return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch { return false; }
}
if (isDirectExecution()) {
  runPostCli(process.argv.slice(2)).catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
