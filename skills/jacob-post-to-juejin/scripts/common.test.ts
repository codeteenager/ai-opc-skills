import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadSkillConfig, parsePostCliArgs, readArticleInput, metadataWarnings } from "./common.js";
import { inspectImages, replaceImageDestination } from "./images.js";
function temp(fn: (dir: string) => void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jacob-agent-prepare-"));
  try { fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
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
test("CLI dry-run is offline, creates no files and does not require agent-browser", () => temp(dir => {
  const file = path.join(dir, "a.md"); fs.writeFileSync(file, "# Title\nBody");
  const before = fs.readdirSync(dir); const cwd = fileURLToPath(new URL(".", import.meta.url));
  const result = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./post-article.ts", import.meta.url)), "--file", file, "--dry-run"], { cwd, encoding: "utf8", env: { ...process.env, PATH: "" } });
  assert.equal(result.status, 0, result.stderr); assert.equal(JSON.parse(result.stdout).mode, "dry-run");
  assert.deepEqual(fs.readdirSync(dir), before);
}));

test("code examples do not supply the title or cover metadata", () => temp(dir => {
  const file = path.join(dir, "a.md");
  fs.writeFileSync(file, "```md\n# Example heading\n<!-- cover_path: secret.env -->\n```\n\n# Actual title\nBody");
  const article = readArticleInput(file, parsePostCliArgs(["--file", file]));
  assert.equal(article.title, "Actual title"); assert.equal(article.coverPath, undefined);
}));

test("inline image destination replacement preserves titles, escapes and balanced parentheses", () => {
  assert.equal(replaceImageDestination('![x](./a(b).png "title")', 'https://example.com/img'), '![x](https://example.com/img "title")');
  assert.equal(replaceImageDestination('![x](<./a b.png> "title")', 'https://example.com/img'), '![x](https://example.com/img "title")');
  assert.equal(replaceImageDestination('![nested [alt]](./x.png)', 'https://example.com/img'), '![nested [alt]](https://example.com/img)');
 });
test("unsupported metadata is preserved as input and explicitly warned, never treated as applied", () => temp(dir => {
  const file = path.join(dir, "article.md");
  fs.writeFileSync(file, "---\ntags: [技术]\ncolumn: 专栏\nvisibility: 私密\ncover: missing.png\n---\n# Title\nBody");
  const article = readArticleInput(file, parsePostCliArgs(["--file", file]));
  assert.equal(article.column, "专栏");
  assert.equal(metadataWarnings(article).length, 4);
  assert.ok(metadataWarnings(article).every(warning => /未自动设置/.test(warning)));
}));
