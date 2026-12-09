import fs from "node:fs";
import path from "node:path";
import { loadSkillConfig, parsePostCliArgs, printPostUsage, readArticleInput, findAuthFile, metadataWarnings } from "./common.js";
import { inspectImages } from "./images.js";
import { stateOutputPath } from "./login.js";
async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) { printPostUsage(); return; }
  const config = loadSkillConfig();
  const options = parsePostCliArgs(args, config);
  const article = readArticleInput(options.filePath, options, config);
  if (options.dryRun) {
    const images = inspectImages(article.body, path.dirname(article.filePath));
    console.log(JSON.stringify({ mode: "dry-run", platform: "juejin", article, images,
      warnings: [...metadataWarnings(article), ...images.filter(image => image.warning).map(image => `${image.url}: ${image.warning}`)] }, null, 2));
    return;
  }
  if (options.outputPath && fs.existsSync(path.resolve(options.outputPath))) throw new Error("结果文件已存在，请使用新路径，避免覆盖文章或凭证。");
  const authFile = findAuthFile(options.cookiePath, options.statePath);
  if (options.outputPath && path.resolve(options.outputPath) === path.resolve(stateOutputPath(authFile))) {
    throw new Error("结果输出不能与登录态保存路径相同");
  }
  const { postArticle: saveDraft } = await import("./juejin-publisher.js");
  const result = await saveDraft({ article, authFile, headless: options.headless, timeoutMs: options.timeoutMs, mode: "draft",
    loginTimeoutMs: options.loginTimeoutMs, qrOutputPath: options.qrOutputPath });
  if (options.outputPath) {
    const output = path.resolve(options.outputPath);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify(result, null, 2), { mode: 0o600, flag: "wx" });
  }
  console.log(JSON.stringify(result, null, 2));
  if (!result.success) process.exitCode = 2;
}
main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
