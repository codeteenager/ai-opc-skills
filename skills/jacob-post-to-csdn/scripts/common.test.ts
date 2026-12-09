import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { configDirs, loadSkillConfig, parsePostCliArgs, readArticleInput, resolveAuthFile, PLATFORM } from "./common.js";
import { loadAuthState, normalizeCookie } from "./auth.js";
import { isDraftSaveResponse, isDraftSaveUrl } from "./evidence.js";
function temp(fn: (dir: string) => void) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jacob-post-test-")); try { fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); } }
test("draft-only, strict flags and timeouts", () => {
  assert.throws(() => parsePostCliArgs(["--file", "a.md", "--publish"]), /仅保存草稿/);
  assert.throws(() => parsePostCliArgs(["--file", "a.md", "--unknown"]), /未知参数/);
  assert.throws(() => parsePostCliArgs(["--file", "--title"]), /缺少值/);
  for (const n of ["0", "-1", "NaN", "Infinity", "1.5"]) assert.throws(() => parsePostCliArgs(["--file", "a.md", "--timeout", n]));
  assert.throws(() => parsePostCliArgs(["--file", "a.md", "--state", "a", "--cookie", "b"]));
  assert.equal(parsePostCliArgs(["--file", "a.md", "--dry-run", "--headful"]).headless, false);
});
test("platform options cannot silently leak across skills", () => {
  assert.throws(() => parsePostCliArgs(["--file", "a.md", PLATFORM === "juejin" ? "--summary" : "--column", "x"]));
  if (PLATFORM === "csdn") assert.throws(() => parsePostCliArgs(["--file", "a.md", "--original", "--repost"]));
});
test("article metadata priority and exact heading handling", () => temp(dir => {
  const article = path.join(dir, "article.md");
  fs.writeFileSync(article, '---\ntitle: 标题\ntags: [文档标签]\noriginal: false\n---\n# 标题\n\n正文\n\n# 标题\n第二节');
  let opts = parsePostCliArgs(["--file", article]);
  let result = readArticleInput(article, opts, { defaultTags: ["默认"], defaultOriginalFlag: true });
  assert.deepEqual(result.tags, ["文档标签"]); assert.equal(result.original, false);
  assert.equal(result.body, "正文\n\n# 标题\n第二节");
  opts = parsePostCliArgs(["--file", article, "--title", "覆盖", "--tags", ""]);
  result = readArticleInput(article, opts, { defaultTags: ["默认"] });
  assert.equal(result.title, "覆盖"); assert.deepEqual(result.tags, []); assert.match(result.body, /^# 标题/);
}));
test("title/body missing rejected; cover paths relative to article", () => temp(dir => {
  const article = path.join(dir, "article.md");
  fs.writeFileSync(article, "no title"); assert.throws(() => readArticleInput(article, parsePostCliArgs(["--file", article])), /标题/);
  fs.writeFileSync(article, "# title"); assert.throws(() => readArticleInput(article, parsePostCliArgs(["--file", article])), /正文为空/);
  fs.writeFileSync(path.join(dir, "cover.png"), "fixture");
  fs.writeFileSync(article, "---\ncover: cover.png\n---\n# title\nbody");
  assert.equal(readArticleInput(article, parsePostCliArgs(["--file", article])).coverPath, path.join(dir, "cover.png"));
}));
test("config/auth priority, no fallback from explicit broken auth", () => temp(dir => {
  const dirs = [path.join(dir, "project"), path.join(dir, "user")]; dirs.forEach(d => fs.mkdirSync(d));
  fs.writeFileSync(path.join(dirs[0], "EXTEND.md"), "---\ndefaultTags: [project]\n---\n");
  fs.writeFileSync(path.join(dirs[1], "EXTEND.md"), "---\ndefaultTags: [user]\n---\n");
  assert.deepEqual(loadSkillConfig(dirs).defaultTags, ["project"]);
  assert.equal(configDirs("/project", "/home", "/xdg")[0], `/project/.jacob-skills/jacob-post-to-${PLATFORM}`);
  fs.writeFileSync(path.join(dirs[0], "cookies.json"), "[]");
  fs.writeFileSync(path.join(dirs[1], "storageState.json"), '{"cookies":[]}');
  assert.equal(resolveAuthFile(undefined, undefined, dirs).kind, "cookie");
  assert.throws(() => resolveAuthFile(undefined, path.join(dir, "missing.json"), dirs));
  assert.throws(() => resolveAuthFile("a", "b", dirs));
}));
test("cookie normalization and malformed auth", () => temp(dir => {
  const c = normalizeCookie({ name: "a", value: "", domain: ".example.com", expirationDate: 99, sameSite: "no_restriction" });
  assert.equal(c.sameSite, "None"); assert.equal(c.expires, 99); assert.equal(c.path, "/");
  assert.throws(() => normalizeCookie({ name: "a" }));
  const file = path.join(dir, "auth.json"); fs.writeFileSync(file, "{}");
  assert.throws(() => loadAuthState({ kind: "storage-state", path: file }));
  assert.throws(() => loadAuthState({ kind: "cookie", path: file }));
}));
test("save evidence rejects unrelated success responses and spoofed hosts", () => {
  const host = PLATFORM === "juejin" ? "api.juejin.cn" : "bizapi.csdn.net";
  const endpoint = PLATFORM === "juejin" ? "/content_api/v1/article_draft/update" : "/blog-console-api/v3/mdeditor/saveArticle";
  const payload = PLATFORM === "juejin" ? { err_no: 0 } : { code: 200, data: { article_id: "123" } };
  assert.equal(isDraftSaveResponse(`https://${host}${endpoint}`, 200, payload), true);
  assert.equal(isDraftSaveResponse(`https://${host}${endpoint}`, 500, payload), false);
  assert.equal(isDraftSaveResponse(`https://${host}/upload`, 200, payload), false);
  assert.equal(isDraftSaveUrl(`https://${host}.evil.test${endpoint}`), false);
  assert.equal(isDraftSaveResponse(`https://${host}${endpoint}`, 200, { code: 500, err_no: 1 }), false);
  if (PLATFORM === "csdn") {
    assert.equal(isDraftSaveResponse(`https://${host}${endpoint}`, 200, { code: 200, data: { id: 0 } }), false);
    assert.equal(isDraftSaveResponse(`https://${host}${endpoint}`, 200, { code: 200, data: { id: "undefined" } }), false);
  }
});
test("dry run works without any auth file and never launches a browser", () => temp(dir => {
  const article = path.join(dir, "article.md"); fs.writeFileSync(article, "# 标题\n正文");
  const script = fileURLToPath(new URL("./post-article.ts", import.meta.url));
  const result = spawnSync(process.execPath, ["--import", "tsx", script, "--file", article, "--dry-run", "--state", path.join(dir, "missing.json")], { cwd: fileURLToPath(new URL(".", import.meta.url)), encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr); assert.equal(JSON.parse(result.stdout).mode, "dry-run");
  const failed = spawnSync(process.execPath, ["--import", "tsx", script, "--file", article, "--publish"], { cwd: fileURLToPath(new URL(".", import.meta.url)), encoding: "utf8" });
  assert.equal(failed.status, 1); assert.match(failed.stderr, /仅保存草稿/);
}));
test("existing output cannot overwrite article and fails before reading auth", () => temp(dir => {
  const article = path.join(dir, "article.md"); const content = "# Title\nBody"; fs.writeFileSync(article, content);
  const script = fileURLToPath(new URL("./post-article.ts", import.meta.url));
  const result = spawnSync(process.execPath, ["--import", "tsx", script, "--file", article, "--output", article, "--state", path.join(dir, "missing.json")], { cwd: fileURLToPath(new URL(".", import.meta.url)), encoding: "utf8" });
  assert.equal(result.status, 1); assert.match(result.stderr, /结果文件已存在/); assert.equal(fs.readFileSync(article, "utf8"), content);
}));
