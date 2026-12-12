import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Browser, Page, Response, type StorageState } from "./agent-browser.js";
import { CREATE, PROFILE, parseArgs, readContent, loadState, saveState, prepareOutput } from "./common.js";
import { currentAccount } from "./login.js";
import { matches, postData, publishInPage, prepareEditor, verifyInPage, type Post } from "./jike-publisher.js";
import { run, report } from "./post.js";

const state: StorageState = { cookies: [], origins: [] };
const content = '--json 中文“原文” 😄\n\n  https://example.com/a?x=1&y=2\n末尾空格  ';
function fixture(options: { existing?: string; failClick?: boolean; response?: unknown; account?: string } = {}) {
  let body = options.existing || "", clicks = 0;
  const post: Post = { id: "new-post-1", content, user: { username: "test-user" }, createdAt: new Date().toISOString() };
  const profile = new Response("profile", { url: `https://web.okjike.com${PROFILE}`, method: "GET", status: 200,
    responseBody: JSON.stringify({ user: { username: options.account || "test-user" } }) });
  const editor = {
    count: async () => 1, isVisible: async () => true,
    evaluate: async (fn: Function) => fn.name === "editorContent" ? body : undefined,
    fill: async (value: string) => { body = value; },
  };
  const page = {
    navigationBaseline: new Set<string>(), evaluate: async () => false,
    responsesSince: async () => [profile], responseBaseline: async () => new Set<string>(),
    waitForTimeout: async () => {},
    locator: (selector: string) => selector.includes("content-editor") ? editor : {
      click: async () => { clicks++; if (options.failClick) throw new Error("effect unknown"); },
    },
    setDeadline: () => {}, browser: { storageState: async () => state },
    waitForResponse: async (_predicate: unknown, o: { filter: (r: Response) => boolean }) => {
      const response = new Response("create", { url: `https://web.okjike.com${CREATE}`, method: "POST", status: 200,
        responseBody: JSON.stringify(options.response || { data: post }) });
      assert.equal(o.filter(response), true);
      assert.equal(o.filter(profile), false);
      return response;
    },
  } as unknown as Page;
  return { page, post, clicks: () => clicks };
}
test("posting requires explicit publish and a known account; no silent fallback", () => {
  assert.throws(() => parseArgs(["--file", "post.txt"]), /必须/);
  assert.throws(() => parseArgs(["--file", "post.txt", "--publish"]), /account/);
  assert.throws(() => parseArgs(["--file", "post.txt", "--publish", "--dry-run"]), /必须/);
  assert.throws(() => parseArgs(["--file", "post.txt", "--dry-run", "--timeout", "Infinity"]), /正整数/);
  assert.throws(() => parseArgs(["--file", "post.txt", "--dry-run", "--headful"]), /未知参数/);
  assert.throws(() => parseArgs(["--file", "one", "--file", "two", "--dry-run"]), /重复/);
  assert.throws(() => parseArgs(["--publish"], true), /登录命令/);
  assert.equal(parseArgs(["--file", "post.txt", "--publish", "--account", "test-user"]).publish, true);
});
test("file input preserves punctuation, emoji, whitespace, leading option text and BOM", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jike-text-"));
  try {
    const file = path.join(dir, "post.txt");
    fs.writeFileSync(file, content); assert.equal(readContent(file), content);
    fs.writeFileSync(file, "\uFEFF" + content); assert.equal(readContent(file), "\uFEFF" + content);
    fs.writeFileSync(file, "  \n"); assert.throws(() => readContent(file), /正文为空/);
    fs.writeFileSync(file, Buffer.from([0xff])); assert.throws(() => readContent(file));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test("dry-run never loads credentials or calls a browser", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jike-preview-")), original = console.log;
  const outputs: string[] = [];
  try {
    const file = path.join(dir, "post.txt"); fs.writeFileSync(file, content);
    console.log = value => { outputs.push(String(value)); };
    await run(["--file", file, "--dry-run", "--state", path.join(dir, "missing-state.json")]);
    assert.equal(JSON.parse(outputs[0]).content, content);
  } finally { console.log = original; fs.rmSync(dir, { recursive: true, force: true }); }
});
test("state files stay private and concurrent changes or symlinks are not overwritten", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jike-state-"));
  try {
    const file = path.join(dir, "state.json");
    assert.equal(loadState(file, false), undefined);
    assert.throws(() => loadState(file, true), /显式/);
    saveState(file, state);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    const before = fs.readFileSync(file); fs.writeFileSync(file, '{"concurrent":true}');
    assert.throws(() => saveState(file, state, before), /其他进程/);
    fs.unlinkSync(file); fs.symlinkSync(path.join(dir, "missing"), file);
    assert.throws(() => loadState(file, false), /普通文件/);
    assert.throws(() => prepareOutput(file), /已存在/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test("CLI operands cannot become shell commands or eval source", async () => {
  const calls: { args: string[]; input?: string }[] = [];
  const browser = new Browser(async (args, input) => {
    calls.push({ args, input });
    return args[0] === "eval" ? { result: { href: "about:blank", value: undefined } } : { url: "about:blank" };
  });
  try {
    await new Page(browser).locator("div[contenteditable]").fill(content);
    assert.deepEqual(calls.find(c => c.args[0] === "fill")!.args.slice(-2), ["--", content]);
    assert.ok(calls.some(c => c.args[0] === "eval" && c.args.includes("--stdin")));
  } finally { await browser.close(); }
});
test("close touches only this session, is idempotent and removes private temporary state", async () => {
  const calls: string[][] = [], browser = new Browser(async args => { calls.push(args); return {}; });
  const dir = browser.directory;
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  await browser.close(); await browser.close();
  assert.deepEqual(calls, [["close"]]); assert.equal(fs.existsSync(dir), false);
});
test("current account needs current-navigation own-profile response, not nicknames or other users", async () => {
  const f = fixture();
  assert.equal(await currentAccount(f.page), "test-user");
  f.page.navigationBaseline = undefined;
  assert.equal(await currentAccount(f.page), undefined);
  f.page.navigationBaseline = new Set();
  f.page.responsesSince = async (_baseline, filter) => {
    const other = new Response("other", { url: `https://web.okjike.com${PROFILE}?username=other`, method: "GET", status: 200,
      responseBody: '{"user":{"username":"other"}}' });
    return filter?.(other) ? [other] : [];
  };
  assert.equal(await currentAccount(f.page), undefined);
});
test("an existing editor draft is not overwritten and never submitted", async () => {
  const f = fixture({ existing: "user draft" });
  await assert.rejects(prepareEditor(f.page, content), /已有草稿/);
  assert.equal(f.clicks(), 0);
});
test("matching create response still requires fresh-session verification", async () => {
  const f = fixture();
  let verifications = 0;
  const result = await publishInPage(f.page, content, "test-user", 1000, async () => { verifications++; return true; });
  assert.equal(f.clicks(), 1); assert.equal(verifications, 1);
  assert.equal(result.success, true); assert.equal(result.submitted, true);
  assert.equal(result.postId, "new-post-1"); assert.ok(result.attemptedAt);
});
test("ambiguous send clicks are never retried, never reported as success", async () => {
  const f = fixture({ failClick: true });
  const result = await publishInPage(f.page, content, "test-user", 1000);
  assert.equal(f.clicks(), 1); assert.equal(result.success, false); assert.equal(result.submitted, true);
  assert.match(result.message!, /不自动重发/);
});
test("pre-send account mismatch cannot be reported as submitted", async () => {
  const f = fixture({ account: "another" });
  const result = await publishInPage(f.page, content, "test-user", 1000);
  assert.equal(f.clicks(), 0); assert.equal(result.submitted, false); assert.equal(result.success, false);
});
test("old, wrong-author or truncated response is never accepted as the new post", async () => {
  for (const change of [{ createdAt: "2020-01-01T00:00:00Z" }, { user: { username: "other" } }, { content: content.trim() }]) {
    const f = fixture(), post = { ...f.post, ...change };
    assert.equal(matches(post, content, "test-user", Date.now()), false);
    const bad = fixture({ response: { data: post } });
    const result = await publishInPage(bad.page, content, "test-user", 1000, async () => { throw new Error("must not verify"); });
    assert.equal(result.success, false); assert.equal(result.postId, "new-post-1"); assert.equal(bad.clicks(), 1);
  }
  assert.equal(postData({ data: { id: "../evil", content } }), undefined);
});
test("fresh reader failure retains post ID without repeating a send", async () => {
  const f = fixture();
  const result = await publishInPage(f.page, content, "test-user", 1000, async () => { throw new Error("read failed"); });
  assert.equal(result.postId, "new-post-1"); assert.equal(result.success, false); assert.equal(f.clicks(), 1);
  f.page.navigationBaseline = undefined;
  await assert.rejects(verifyInPage(f.page, f.post, content, "test-user", Date.now(), 1), /基线/);
});
test("result IO failure never hides confirmed platform result or authorizes a resend", () => {
  const original = console.log, outputs: string[] = [];
  try {
    console.log = value => { outputs.push(String(value)); };
    assert.equal(report({ success: true, submitted: true, account: "test-user", content, postId: "new" }, "/missing-jike-parent/result.json"), 1);
    assert.equal(JSON.parse(outputs[0]).success, true); assert.equal(JSON.parse(outputs[0]).postId, "new");
  } finally { console.log = original; }
});
