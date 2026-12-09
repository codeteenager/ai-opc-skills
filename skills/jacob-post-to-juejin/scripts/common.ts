import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import matter from "gray-matter";
import type { ArticleInput, AuthFileRef, PostCliOptions, SkillConfig } from "./types.js";

export const SKILL_NAME = "jacob-post-to-juejin";
export const PLATFORM: string = "juejin";
export const JUEJIN_EDITOR_URL = "https://juejin.cn/editor/drafts/new?v=2";
export const CREATOR_HOME_URL = PLATFORM === "juejin" ? "https://juejin.cn/creator/content" : "https://mp.csdn.net/";

export function configDirs(cwd = process.cwd(), home = os.homedir(), xdg = process.env.XDG_CONFIG_HOME): string[] {
  return [path.join(cwd, ".jacob-skills", SKILL_NAME),
    path.join(xdg || path.join(home, ".config"), "jacob-skills", SKILL_NAME),
    path.join(home, ".jacob-skills", SKILL_NAME)];
}
export function loadSkillConfig(dirs = configDirs()): SkillConfig {
  for (const dir of dirs) {
    const file = path.join(dir, "EXTEND.md");
    if (!fs.existsSync(file)) continue;
    const data = matter(fs.readFileSync(file, "utf8")).data as SkillConfig;
    if (data.defaultTimeoutMs !== undefined) positiveTimeout(String(data.defaultTimeoutMs));
    return data;
  }
  return {};
}
export function resolveAuthFile(cookiePath?: string, statePath?: string, dirs = configDirs()): AuthFileRef {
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
  throw new Error("未找到登录态。请运行 export-storage-state.ts，或传入 --state / --cookie。");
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
    ...(PLATFORM === "juejin" ? { "--column": "column", "--visibility": "visibility" } : { "--summary": "summary", "--category": "category" }),
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--publish") throw new Error("该 skill 仅保存草稿，不支持 --publish 正式发布");
    if (flag === "--draft") continue;
    if (flag === "--dry-run") { options.dryRun = true; continue; }
    if (flag === "--headful") { options.headless = false; continue; }
    if (PLATFORM === "csdn" && (flag === "--original" || flag === "--repost")) {
      if (options.original !== undefined) throw new Error("--original / --repost 只能指定一次");
      options.original = flag === "--original"; continue;
    }
    const key = valueFlags[flag];
    if (!key) throw new Error(`未知参数: ${flag}`);
    const value = argv[++i];
    if (value === undefined || value.startsWith("--")) throw new Error(`参数 ${flag} 缺少值`);
    if (key === "timeoutMs") options.timeoutMs = positiveTimeout(value);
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
function originalValue(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (["true", "原创"].includes(String(value))) return true;
  if (["false", "转载"].includes(String(value))) return false;
  return undefined;
}
export function readArticleInput(file: string, options: PostCliOptions, config: SkillConfig = {}): ArticleInput {
  const filePath = path.resolve(file);
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = matter(raw);
  const fm = parsed.data;
  const firstHeading = parsed.content.match(/^#{1,2}\s+(.+)$/m)?.[1]?.trim();
  const title = text(options.title) ?? text(fm.title) ?? firstHeading;
  if (!title) throw new Error("文章缺少标题；请指定 --title、frontmatter title 或 Markdown 标题");
  let body = parsed.content.trim();
  // Remove only a matching leading H1, never an interior heading.
  const leading = body.match(/^#\s+([^\n]+)(?:\n|$)/);
  if (leading?.[1].trim() === title) body = body.slice(leading[0].length).trim();
  if (!body) throw new Error("文章正文为空");
  const coverComment = parsed.content.match(/<!--\s*cover_path:\s*(.*?)\s*-->/)?.[1];
  const coverFromArticle = text(fm.cover) ?? text(fm.coverImage) ?? text(fm.featureImage) ?? text(fm.image) ?? text(coverComment);
  const coverPath = options.coverPath ? path.resolve(options.coverPath) : coverFromArticle ? path.resolve(path.dirname(filePath), coverFromArticle) : undefined;
  if (coverPath && !fs.statSync(coverPath).isFile()) throw new Error(`封面不是文件: ${coverPath}`);
  const summary = text(options.summary) ?? text(fm.summary) ?? text(fm.abstract) ?? text(fm.excerpt);
  return { filePath, content: body, body, frontmatter: fm, title,
    tags: options.tags ?? (fm.tags !== undefined ? list(fm.tags) : list(config.defaultTags)),
    column: text(options.column) ?? text(fm.column) ?? text(config.defaultColumn),
    visibility: text(options.visibility) ?? text(fm.visibility) ?? text(config.defaultVisibility),
    summary, category: text(options.category) ?? text(fm.category) ?? list(fm.categories)[0] ?? list(config.defaultCategories)[0],
    original: options.original ?? originalValue(fm.original) ?? originalValue(config.defaultOriginalFlag),
    cover: coverPath, coverPath };
}
export function extractArticleIdFromUrl(url: string): string | undefined {
  return url.match(/\/(?:post|article|draft|drafts)\/(\d+)/)?.[1];
}
export function printPostUsage(): void {
  console.log(`保存 ${PLATFORM} 草稿（不会正式发布）\n` +
    `  post-article.ts --file article.md [--title 标题] [--tags 标签1,标签2]\n` +
    `  [--cover ./cover.png] [--state state.json | --cookie cookies.json]\n` +
    `  [--headful] [--timeout 45000] [--draft] [--dry-run] [--output result.json]\n` +
    (PLATFORM === "juejin" ? `  [--column 专栏] [--visibility 可见性]\n` : `  [--summary 摘要] [--category 分类] [--original | --repost]\n`) +
    `--dry-run 只读取本地文章，不读取登录态、不联网。--publish 被拒绝。`);
}
