import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { prepareResultOutput, reportResult, runPostCli } from "./post-article.js";
import type { PublishResult } from "./types.js";

const saved: PublishResult = {
  mode: "draft", success: true, title: "Fixture", articleId: "123",
  editorUrl: "https://editor.csdn.net/md/?articleId=123",
  verification: { checkedInFreshSession: true, titleMatches: true, bodyMatches: true,
    saveResponseObserved: true, imageCount: 0, localImageCount: 0 },
};
async function fixture(fn: (dir: string) => Promise<void> | void) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "csdn-output-test-"));
  try { await fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
async function capture(fn: () => Promise<void> | void) {
  const stdout: string[] = [], stderr: string[] = [];
  const log = console.log, error = console.error, exitCode = process.exitCode;
  console.log = value => { stdout.push(String(value)); };
  console.error = value => { stderr.push(String(value)); };
  try { await fn(); return { stdout, stderr, exitCode: process.exitCode }; }
  finally { console.log = log; console.error = error; process.exitCode = exitCode; }
}

test("invalid output parent fails before auth lookup or publisher invocation", async () => fixture(async dir => {
  const article = path.join(dir, "article.md"), parent = path.join(dir, "file");
  fs.writeFileSync(article, "# Fixture\nBody"); fs.writeFileSync(parent, "untouched");
  let calls = 0;
  await assert.rejects(runPostCli(["--file", article, "--output", path.join(parent, "result.json"),
    "--state", path.join(dir, "missing-state.json")], async () => { calls++; return saved; }), /EEXIST|ENOTDIR/);
  assert.equal(calls, 0);
  assert.equal(fs.readFileSync(parent, "utf8"), "untouched");
}));

test("output preflight creates only its parent and refuses dangling symlinks", async () => fixture(dir => {
  const output = path.join(dir, "new", "result.json");
  assert.equal(prepareResultOutput(output), output);
  assert.equal(fs.existsSync(output), false);
  fs.symlinkSync(path.join(dir, "missing"), output);
  assert.throws(() => prepareResultOutput(output), /结果文件已存在/);
}));

test("successful result output is private and stdout preserves verification", async () => fixture(async dir => {
  const output = prepareResultOutput(path.join(dir, "result.json"));
  const observed = await capture(() => { assert.equal(reportResult(saved, output), 0); });
  assert.deepEqual(JSON.parse(observed.stdout[0]), saved);
  assert.deepEqual(JSON.parse(fs.readFileSync(output, "utf8")), saved);
  assert.equal(fs.statSync(output).mode & 0o777, 0o600);
  assert.deepEqual(observed.stderr, []);
}));

test("a late output collision never hides the saved ID or retries publishing", async () => fixture(async dir => {
  const article = path.join(dir, "article.md"), output = path.join(dir, "result.json");
  fs.writeFileSync(article, "# Fixture\nBody");
  let calls = 0;
  const observed = await capture(() => runPostCli(["--file", article, "--output", output], async () => {
    calls++; fs.writeFileSync(output, "other process result"); return saved;
  }));
  assert.equal(calls, 1);
  assert.equal(observed.exitCode, 1);
  const result = JSON.parse(observed.stdout[0]);
  assert.equal(result.success, true);
  assert.equal(result.articleId, saved.articleId);
  assert.deepEqual(result.verification, saved.verification);
  assert.match(result.warnings.at(-1), /结果文件写入失败.*不要因此重新提交/);
  assert.equal(fs.readFileSync(output, "utf8"), "other process result");
}));

test("output failure also preserves an unconfirmed draft result and its warnings", async () => fixture(async dir => {
  const output = path.join(dir, "deleted-parent", "result.json");
  const result = { ...saved, success: false, warnings: ["先检查草稿箱"] };
  const observed = await capture(() => { assert.equal(reportResult(result, output), 1); });
  const printed = JSON.parse(observed.stdout[0]);
  assert.equal(printed.success, false);
  assert.equal(printed.articleId, "123");
  assert.equal(printed.warnings[0], "先检查草稿箱");
  assert.equal(result.warnings.length, 1, "reporting must not mutate the publisher result");
}));

test("dry run does not create output directories or invoke the publisher", async () => fixture(async dir => {
  const article = path.join(dir, "article.md"), output = path.join(dir, "new", "result.json");
  fs.writeFileSync(article, "# Fixture\nBody");
  await capture(() => runPostCli(["--file", article, "--dry-run", "--output", output,
    "--state", path.join(dir, "missing.json")], async () => { throw new Error("must not publish"); }));
  assert.equal(fs.existsSync(path.dirname(output)), false);
}));

test("CLI executes through an installed directory alias containing spaces", async () => fixture(dir => {
  const alias = path.join(dir, "installed skill");
  fs.symlinkSync(fileURLToPath(new URL(".", import.meta.url)), alias, process.platform === "win32" ? "junction" : "dir");
  const article = path.join(dir, "article.md"); fs.writeFileSync(article, "# Fixture\nBody");
  const result = spawnSync(process.execPath, ["--import", path.join(alias, "node_modules/tsx/dist/loader.mjs"),
    path.join(alias, "post-article.ts"), "--file", article, "--dry-run", "--state", path.join(dir, "missing.json")],
    {cwd:dir, encoding:"utf8", timeout:20000});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).mode, "dry-run");
}));
