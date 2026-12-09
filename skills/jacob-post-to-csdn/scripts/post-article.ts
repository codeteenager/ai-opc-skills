import fs from "node:fs";
import path from "node:path";
import { loadSkillConfig, parsePostCliArgs, printPostUsage, readArticleInput, resolveAuthFile } from "./common.js";
async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) { printPostUsage(); return; }
  const config = loadSkillConfig();
  const options = parsePostCliArgs(args, config);
  const article = readArticleInput(options.filePath, options, config);
  if (options.dryRun) { console.log(JSON.stringify({ mode: "dry-run", platform: "csdn", article }, null, 2)); return; }
  if (options.outputPath && fs.existsSync(path.resolve(options.outputPath))) throw new Error("结果文件已存在，请使用新路径，避免覆盖文章或凭证。");
  const authFile = resolveAuthFile(options.cookiePath, options.statePath);
  const { publishArticle: saveDraft } = await import("./csdn-publisher.js");
  const result = await saveDraft({ article, authFile, headless: options.headless, timeoutMs: options.timeoutMs, coverPath: article.coverPath });
  if (options.outputPath) {
    const output = path.resolve(options.outputPath);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify(result, null, 2), { mode: 0o600, flag: "wx" });
  }
  console.log(JSON.stringify(result, null, 2));
  if (!result.success) process.exitCode = 2;
}
main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
