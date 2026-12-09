import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import matter from "gray-matter";
import { unified } from "unified";
import remarkParse from "remark-parse";
import type { ArticleInput, AuthFileRef, PostCliOptions, SkillConfig } from "./types.js";

export const SKILL_NAME = "jacob-post-to-juejin";
export const PLATFORM = "juejin";
export const JUEJIN_EDITOR_URL = "https://juejin.cn/editor/drafts/new?v=2";
export const CREATOR_HOME_URL = "https://juejin.cn/creator/content";

function parseFrontmatter(raw: string) {
  raw = raw.replace(/^\uFEFF/, "");
  const language = matter.test(raw) ? matter.language(raw).name : "";
  if (language && language !== "yaml" && language !== "json") throw new Error("Frontmatter 只支持 YAML 或 JSON 数据");
  return matter(raw);
}

export function configDirs(cwd = process.cwd(), home = os.homedir(), xdg = process.env.XDG_CONFIG_HOME): string[] {
  return [path.join(cwd, ".jacob-skills", SKILL_NAME),
    path.join(xdg || path.join(home, ".config"), "jacob-skills", SKILL_NAME),
    path.join(home, ".jacob-skills", SKILL_NAME)];
}
export function loadSkillConfig(dirs = configDirs()): SkillConfig {
  for (const dir of dirs) {
    const file = path.join(dir, "EXTEND.md");
    if (!fs.existsSync(file)) continue;
    const data = parseFrontmatter(fs.readFileSync(file, "utf8")).data as SkillConfig;
    if (data.defaultTimeoutMs !== undefined) positiveTimeout(String(data.defaultTimeoutMs));
    return data;
  }
  return {};
}
export function findAuthFile(cookiePath?: string, statePath?: string, dirs = configDirs()): AuthFileRef | undefined {
  if (cookiePath && statePath) throw new Error("--cookie 与 --state 不能同时使用");
  if (cookiePath || statePath) {
    const file = path.resolve(statePath || cookiePath!);
    if (!fs.statSync(file).isFile()) throw new Error(`登录态不是文件: ${file}`);
    return { kind: statePath ? "storage-state" : "cookie", path: file };
  }
  for (const dir of dirs) {
    for (const [name, kind] of [["storageState.json", "storage-state"], ["cookies.json", "cookie"]] as const) {
      const file = path.join(dir, name);
      if (fs.existsSync(file) && fs.statSync(file).isFile()) return { kind, path: file };
    }
  }
  return undefined;
}
export function positiveTimeout(raw: string): number {
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error("timeout 必须是正整数毫秒");
  return value;
}
export function list(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(item => list(item));
  return typeof value === "string" ? value.split(/[,，]/).map(item => item.trim()).filter(Boolean) : [];
}
export function parsePostCliArgs(argv: string[], config: SkillConfig = {}): PostCliOptions {
  const options: PostCliOptions = { filePath: "", tags: undefined, headless: true, timeoutMs: config.defaultTimeoutMs ?? 45000, dryRun: false };
  const valueFlags: Record<string, keyof PostCliOptions> = {
    "--file": "filePath", "--title": "title", "--cover": "coverPath", "--tags": "tags",
    "--cookie": "cookiePath", "--state": "statePath", "--timeout": "timeoutMs", "--output": "outputPath",
    "--login-timeout": "loginTimeoutMs", "--qr-output": "qrOutputPath",
    "--column": "column", "--visibility": "visibility",
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--publish") throw new Error("该 skill 仅保存草稿，不支持 --publish 正式发布");
    if (flag === "--draft") continue;
    if (flag === "--dry-run") { options.dryRun = true; continue; }
    if (flag === "--headful") { options.headless = false; continue; }
    const key = valueFlags[flag];
    if (!key) throw new Error(`未知参数: ${flag}`);
    const value = argv[++i];
    if (value === undefined || value.startsWith("--")) throw new Error(`参数 ${flag} 缺少值`);
    if (key === "timeoutMs" || key === "loginTimeoutMs") options[key] = positiveTimeout(value);
    else if (key === "tags") options.tags = list(value);
    else (options as unknown as Record<string, unknown>)[key] = value;
  }
  if (!options.filePath) throw new Error("缺少 --file <article.md>");
  positiveTimeout(String(options.timeoutMs));
  if (options.cookiePath && options.statePath) throw new Error("--cookie 与 --state 不能同时使用");
  return options;
}
function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
export function readArticleInput(file: string, options: PostCliOptions, config: SkillConfig = {}): ArticleInput {
  const filePath = path.resolve(file);
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = parseFrontmatter(raw);
  const fm = parsed.data;
  const tree = unified().use(remarkParse).parse(parsed.content);
  const heading = tree.children.find(node => node.type === "heading" && node.depth <= 2);
  const firstHeading = heading?.position
    ? parsed.content.slice(heading.position.start.offset, heading.position.end.offset).split("\n")[0].replace(/^#{1,2}\s+/, "").trim()
    : undefined;
  const title = text(options.title) ?? text(fm.title) ?? firstHeading;
  if (!title) throw new Error("文章缺少标题；请指定 --title、frontmatter title 或 Markdown 标题");
  let body = parsed.content.trim();
  // Remove only a matching leading H1, never an interior heading.
  const leading = body.match(/^#\s+([^\n]+)(?:\n|$)/);
  if (leading?.[1].trim() === title) body = body.slice(leading[0].length).trim();
  if (!body) throw new Error("文章正文为空");
  const coverComment = tree.children.flatMap(node => node.type === "html"
    ? [node.value.match(/<!--\s*cover_path:\s*(.*?)\s*-->/)?.[1]] : []).find(Boolean);
  const coverFromArticle = text(fm.cover) ?? text(fm.coverImage) ?? text(fm.featureImage) ?? text(fm.image) ?? text(coverComment);
  const coverPath = options.coverPath ? path.resolve(options.coverPath) : coverFromArticle ? path.resolve(path.dirname(filePath), coverFromArticle) : undefined;
  return { filePath, content: body, body, frontmatter: fm, title,
    tags: options.tags ?? (fm.tags !== undefined ? list(fm.tags) : list(config.defaultTags)),
    column: text(options.column) ?? text(fm.column) ?? text(config.defaultColumn),
    visibility: text(options.visibility) ?? text(fm.visibility) ?? text(config.defaultVisibility),
    cover: coverPath, coverPath };
}
export function extractArticleIdFromUrl(url: string): string | undefined {
  return url.match(/\/(?:post|article|draft|drafts)\/(\d+)/)?.[1];
}
export function metadataWarnings(article: ArticleInput): string[] {
  const warnings: string[] = [];
  if (article.tags.length) warnings.push("标签未自动设置，请在草稿中手动补充。");
  if (article.column) warnings.push("专栏未自动设置，请手动补充。");
  if (article.cover) warnings.push("封面未自动设置，请手动补充。");
  if (article.visibility) warnings.push("可见性未自动设置，请手动检查。");
  return warnings;
}
export function printPostUsage(): void {
  console.log(`保存 ${PLATFORM} 草稿（不会正式发布）\n` +
    `  post-article.ts --file article.md [--title 标题] [--tags 标签1,标签2]\n` +
    `  [--cover ./cover.png] [--state state.json | --cookie cookies.json]\n` +
    `  [--headful（仅调试）] [--timeout 45000] [--login-timeout 180000] [--qr-output login.png]\n` +
    `  [--draft] [--dry-run] [--output result.json]\n` +
    `  [--column 专栏] [--visibility 可见性]\n` +
    `标签/专栏/封面/可见性仅兼容读取并提示手动设置，不操作未验证控件。\n` +
    `--dry-run 只读取本地文章，不读取登录态、不联网。--publish 被拒绝。`);
}
