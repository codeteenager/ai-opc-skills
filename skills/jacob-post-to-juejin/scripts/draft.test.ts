import test from "node:test";
import assert from "node:assert/strict";
import { clickSaveDraft, confirmDraft, compareEditorContent } from "./draft.js";
import { fillBody, fillTitle, uploadImagesInMarkdown } from "./juejin-publisher.js";
import { draftEditorUrl, uploadedImageUri } from "./evidence.js";
import { Response, type Browser, type Page, type createBrowser } from "./agent-browser.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const target = "https://juejin.cn/editor/drafts/123";
const expected = { title: "Title", body: "Final body\n\n![x](https://example.com/x.png)" };
function verificationFixture(contents: typeof expected[], observed = false, userId = "123") {
  let reads = 0, closed = false;
  const navigations: string[] = [];
  const context = { closed: false, storageState: async () => ({ cookies: [], origins: [] }) } as unknown as Browser;
  const source = {
    setDefaultTimeout() {}, refreshUrl: async () => {}, url: () => target,
    responsesSince: async () => observed ? [new Response("new", { method: "POST", status: 200,
      url: "https://api.juejin.cn/content_api/v1/article_draft/update", responseBody: '{"err_no":0}' })] : [],
    waitForTimeout: async () => new Promise(resolve => setTimeout(resolve, 1)),
  } as unknown as Page;
  const reader = {
    setDefaultTimeout() {}, goto: async (url: string) => { assert.equal(url, target); navigations.push(url); },
    url: () => target, waitForTimeout: source.waitForTimeout,
    evaluate: async (fn: Function) => fn.toString().includes("not_self=0")
      ? { status: "authenticated", userId }
      : contents[Math.min(reads++, contents.length - 1)],
  } as unknown as Page;
  const factory = (async (_: unknown, headless: boolean) => {
    assert.equal(headless, true);
    const browser = { newPage: async () => reader, close: async () => { closed = true; } } as unknown as Browser;
    return { browser, context: browser };
  }) as typeof createBrowser;
  return { source, context, factory, navigations, closed: () => closed };
}

test("autosave without an explicit save button is verified by fresh-session readback", async () => {
  const absent = { count: async () => 0, filter() { return this; } };
  assert.equal(await clickSaveDraft({ getByRole: () => absent, locator: () => absent } as unknown as Page), false);
  const f = verificationFixture([expected]);
  const result = await confirmDraft(f.source, f.context, "123", expected, new Set(), 100, f.factory);
  assert.equal(result.verification.bodyMatches, true);
  assert.equal(result.verification.checkedInFreshSession, true);
  assert.equal(result.verification.saveResponseObserved, false);
  assert.equal(result.message, undefined);
  assert.deepEqual(f.navigations, [target]);
  assert.equal(f.closed(), true);
});
test("a partial autosave response is not final proof; only repeat reads of the same draft", async () => {
  const f = verificationFixture([{ title: "Title", body: "partial body" }, expected], true);
  const result = await confirmDraft(f.source, f.context, "123", expected, new Set(), 100, f.factory);
  assert.equal(result.verification.bodyMatches, true);
  assert.equal(result.verification.saveResponseObserved, true);
  assert.equal(f.navigations.length, 2);
});
test("business-success response plus stale persisted content remains unconfirmed", async () => {
  const f = verificationFixture([{ title: "Title", body: "partial" }], true);
  const result = await confirmDraft(f.source, f.context, "123", expected, new Set(), 5, f.factory);
  assert.equal(result.verification.bodyMatches, false);
  assert.match(result.message!, /未.*一致/);
  assert.equal(f.closed(), true);
});
test("readback rejects a different account and never claims verification", async () => {
  const f = verificationFixture([expected], true, "456");
  const result = await confirmDraft(f.source, f.context, "123", expected, new Set(), 100, f.factory);
  assert.equal(result.verification.checkedInFreshSession, false);
  assert.match(result.message!, /同一账号/);
  assert.equal(f.closed(), true);
});
test("unknown/new or external draft URLs never start the readback browser", async () => {
  for (const url of ["https://juejin.cn/editor/drafts/new?v=2", "https://juejin.cn.evil.test/editor/drafts/123", "http://juejin.cn/editor/drafts/123", "https://juejin.cn/post/123"]) {
    assert.equal(draftEditorUrl(url), undefined);
    const f = verificationFixture([expected]);
    f.source.url = () => url;
    const result = await confirmDraft(f.source, f.context, "123", expected, new Set(), 5, f.factory);
    assert.equal(result.editorUrl, undefined);
    assert.equal(f.navigations.length, 0);
  }
});
test("only explicit draft save labels are eligible, and an ambiguous click is never repeated", async () => {
  let clicks = 0;
  const locator = { first() { return this; }, filter() { return this; }, count: async () => 1, isVisible: async () => true,
    click: async () => { clicks++; throw new Error("unknown effect"); } };
  const page = { getByRole: (_: string, opts: { name: RegExp }) => {
    assert.equal(opts.name.test("发布"), false); assert.equal(opts.name.test("正式发布"), false); return locator;
  }, locator: () => locator } as unknown as Page;
  await assert.rejects(clickSaveDraft(page), /unknown effect/);
  assert.equal(clicks, 1);
});
test("body equality tolerates line endings only, never trims or ignores lost text/images", () => {
  assert.deepEqual(compareEditorContent({ title: "t", body: "a\r\nb" }, { title: "t", body: "a\nb" }), { titleMatches: true, bodyMatches: true });
  assert.equal(compareEditorContent({ title: "t", body: "b " }, { title: "t", body: "b" }).bodyMatches, false);
});
test("CodeMirror write needs no focus method; partial failure never appends another body", async () => {
  let value = "old", writes = 0;
  const host = { CodeMirror: { getValue: () => value, setValue: (next: string) => { writes++; value = next; } } };
  const mirror = { first() { return this; }, count: async () => 1, isVisible: async () => true,
    evaluate: async (fn: Function, arg: string) => fn(host, arg) };
  const page = { locator: () => mirror, keyboard: { insertText: () => { throw new Error("must not append"); } } } as unknown as Page;
  await fillBody(page, "body");
  await fillBody(page, "body");
  assert.equal(value, "body"); assert.equal(writes, 1);
  host.CodeMirror.setValue = next => { value = next; throw new Error("after write"); };
  await assert.rejects(fillBody(page, "other"), /after write/);
  assert.equal(value, "other");
});
test("title replacement is verified rather than trusting a failed clear/select-all", async () => {
  const input = { value: "old", setAttribute() {} };
  const locator = { first() { return this; }, count: async () => 1, isVisible: async () => true,
    fill: async (value: string) => { input.value = value; }, evaluate: async (fn: Function) => fn(input) };
  const page = { getByPlaceholder: () => locator, locator: () => locator } as unknown as Page;
  await fillTitle(page, "--json 中文"); assert.equal(input.value, "--json 中文");
  locator.fill = async () => {};
  await assert.rejects(fillTitle(page, "new"), /核对失败/);
});
test("upload evidence rejects spoofed hosts, errors and multiple-result batches", () => {
  const url = "https://imagex.bytedanceapi.com/";
  const payload = { Result: { Results: [{ Uri: "tos-cn/image.png" }] } };
  assert.equal(uploadedImageUri(url, 200, payload), "tos-cn/image.png");
  assert.equal(uploadedImageUri(url + "", 500, payload), undefined);
  assert.equal(uploadedImageUri("https://bytedanceapi.com.evil.test/", 200, payload), undefined);
  assert.equal(uploadedImageUri(url, 200, { Result: { Results: [payload.Result.Results[0], payload.Result.Results[0]] } }), undefined);
  assert.equal(uploadedImageUri(url, 200, { ResponseMetadata: { Error: {} }, ...payload }), undefined);
  assert.equal(uploadedImageUri(url, 200, { Result: { Results: [{ Uri: "a/../b" }] } }), undefined);
});
test("unconfirmed upload stops the queue, preventing late responses from replacing the next file", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jacob-upload-test-"));
  try {
    for (const name of ["a.png", "b.png"]) fs.writeFileSync(path.join(dir, name), "fixture");
    let uploads = 0;
    const input = { nth() { return this; }, setInputFiles: async () => { uploads++; } };
    const page = { evaluate: async () => [0], locator: () => input, responseBaseline: async () => new Set(),
      waitForResponse: async () => { throw new Error("timeout"); } } as unknown as Page;
    const markdown = "![a](./a.png)\n![b](./b.png)";
    const result = await uploadImagesInMarkdown(page, markdown, dir, 1);
    assert.equal(uploads, 1); assert.equal(result.markdown, markdown);
    assert.match(result.warnings[0], /停止后续上传/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test("successful uploads reuse the same file and preserve inline/reference titles and code examples", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jacob-upload-success-"));
  try {
    fs.writeFileSync(path.join(dir, "a(b).png"), "fixture");
    let uploads = 0;
    const input = { nth() { return this; }, setInputFiles: async () => { uploads++; } };
    const response = new Response("upload", { method: "POST", status: 200, url: "https://imagex.bytedanceapi.com/",
      responseBody: '{"Result":{"Results":[{"Uri":"tos-cn/asset.png"}]}}' });
    const page = { evaluate: async () => [0], locator: () => input, responseBaseline: async () => new Set(),
      waitForResponse: async (predicate: (r: Response) => Promise<boolean>) => {
        assert.equal(await predicate(response), true); return response;
      } } as unknown as Page;
    const markdown = '```md\n![x](./a(b).png)\n```\n\n![x](./a(b).png "title")\n\n![ref][photo]\n\n[photo]: ./a(b).png "ref title"';
    const result = await uploadImagesInMarkdown(page, markdown, dir, 100);
    assert.equal(uploads, 1);
    assert.deepEqual(result.warnings, []);
    assert.ok(result.markdown.startsWith('```md\n![x](./a(b).png)\n```'));
    assert.match(result.markdown, /\]\(https:\/\/p3-juejin\.byteimg\.com\/.* "title"\)/);
    assert.match(result.markdown, /!\[ref\]\(https:\/\/p3-juejin\.byteimg\.com\/.* "ref title"\)/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test("ambiguous body upload inputs are not guessed or used", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jacob-upload-controls-"));
  try {
    fs.writeFileSync(path.join(dir, "a.png"), "fixture");
    const page = { evaluate: async () => [0, 1], locator: () => { throw new Error("must not guess"); } } as unknown as Page;
    const markdown = "![a](./a.png)";
    const result = await uploadImagesInMarkdown(page, markdown, dir, 100);
    assert.equal(result.markdown, markdown);
    assert.match(result.warnings[0], /不唯一/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
