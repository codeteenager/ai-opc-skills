import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configDirs, loadSkillConfig, parsePostCliArgs, readArticleInput, PLATFORM } from "./common.js";
import { inspectImages } from "./images.js";
function temp(fn: (dir: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jacob-agent-prepare-"));
  try { fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
test("article metadata priority, explicit empty tags and exact leading heading", () => temp(dir => {
  const file = path.join(dir, "a.md");
  fs.writeFileSync(file, '---\ntitle: 标题\ntags: [文档]\noriginal: false\n---\n# 标题\n\n正文\n\n# 标题\n第二节');
  const result = readArticleInput(file, parsePostCliArgs(["--file", file]), { defaultTags: ["默认"], defaultOriginalFlag: true });
  assert.deepEqual(result.tags, ["文档"]); assert.equal(result.original, false);
  assert.equal(result.body, "正文\n\n# 标题\n第二节");
  const override = readArticleInput(file, parsePostCliArgs(["--file", file, "--title", "覆盖", "--tags", ""]));
  assert.equal(override.title, "覆盖"); assert.deepEqual(override.tags, []); assert.match(override.body, /^# 标题/);
}));
test("title/body validation and article-relative cover path", () => temp(dir => {
  const file = path.join(dir, "a.md");
  fs.writeFileSync(file, "no title"); assert.throws(() => readArticleInput(file, parsePostCliArgs(["--file", file])), /标题/);
  fs.writeFileSync(file, "# Title"); assert.throws(() => readArticleInput(file, parsePostCliArgs(["--file", file])), /正文为空/);
  fs.writeFileSync(path.join(dir, "cover.png"), "fixture");
  fs.writeFileSync(file, "---\ncover: cover.png\n---\n# Title\nBody");
  assert.equal(readArticleInput(file, parsePostCliArgs(["--file", file])).coverPath, path.join(dir, "cover.png"));
}));
test("config uses the first existing directory only", () => temp(dir => {
  const dirs = [path.join(dir, "project"), path.join(dir, "user")]; dirs.forEach(d => fs.mkdirSync(d));
  for (let i = 0; i < dirs.length; i++) fs.writeFileSync(path.join(dirs[i], "EXTEND.md"), `---\ndefaultTags: [${i === 0 ? "project" : "user"}]\n---`);
  assert.deepEqual(loadSkillConfig(dirs).defaultTags, ["project"]);
  assert.equal(configDirs("/project", "/home", "/xdg")[0], `/project/.jacob-skills/jacob-post-to-${PLATFORM}`);
}));
test("frontmatter is data, including BOM and JSON", () => temp(dir => {
  const file = path.join(dir, "a.md"); const code = '---javascript\n(process.env.JACOB_PREPARE_TEST="executed", {title:"Title"})\n---\nBody';
  delete process.env.JACOB_PREPARE_TEST;
  for (const bom of ["", "\uFEFF"]) {
    fs.writeFileSync(file, bom + code);
    assert.throws(() => readArticleInput(file, parsePostCliArgs(["--file", file])), /YAML 或 JSON/);
    fs.writeFileSync(path.join(dir, "EXTEND.md"), bom + code);
    assert.throws(() => loadSkillConfig([dir]), /YAML 或 JSON/);
    assert.equal(process.env.JACOB_PREPARE_TEST, undefined);
  }
  fs.writeFileSync(file, '---json\n{"title":"JSON title"}\n---\nBody');
  assert.equal(readArticleInput(file, parsePostCliArgs(["--file", file])).title, "JSON title");
}));
test("image AST skips code/comments and handles titled, spaced and referenced images", () => temp(dir => {
  fs.writeFileSync(path.join(dir, "a b.png"), "fixture");
  const body = '```md\n![code](./secret.env)\n```\n\n`![inline](./secret.env)`\n\n<!-- ![comment](./secret.env) -->\n\n![actual](<./a b.png> "title")\n\n![ref][photo]\n\n[photo]: ./a%20b.png\n\n![remote](https://example.com/a.png)';
  const images = inspectImages(body, dir);
  assert.equal(images.length, 3); assert.equal(images[0].localPath, path.join(dir, "a b.png"));
  assert.equal(images[1].localPath, images[0].localPath); assert.ok(images[1].definitionRange);
  assert.equal(images[2].kind, "remote"); assert.equal(images[2].localPath, undefined);
  const [start, end] = images[0].sourceRange;
  assert.equal(body.slice(start, end), '![actual](<./a b.png> "title")');
}));
test("unsafe protocols, missing files and non-image files produce warnings", () => temp(dir => {
  fs.writeFileSync(path.join(dir, "secret.env"), "private");
  const images = inspectImages('![a](javascript:alert)\n![b](./missing.png)\n![c](./secret.env)', dir);
  assert.equal(images[0].kind, "unsupported"); assert.ok(images.every(i => i.warning));
}));
test("code examples do not supply the title or cover metadata", () => temp(dir => {
  const file = path.join(dir, "a.md");
  fs.writeFileSync(file, "```md\n# Example heading\n<!-- cover_path: secret.env -->\n```\n\n# Actual title\nBody");
  const article = readArticleInput(file, parsePostCliArgs(["--file", file]));
  assert.equal(article.title, "Actual title"); assert.equal(article.coverPath, undefined);
}));
