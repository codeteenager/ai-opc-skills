import test from "node:test";
import assert from "node:assert/strict";
import { clickSaveDraft, confirmDraft, compareEditorContent } from "./draft.js";
import { fillBody, fillTitle, uploadImagesInMarkdown } from "./csdn-publisher.js";
import { draftEditorUrl, uploadedImageUrl } from "./evidence.js";
import { Response, type Browser, type Page, type createBrowser } from "./agent-browser.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const target = "https://editor.csdn.net/md/?articleId=123";
const expected = { title: "Title", body: "Final body\n\n![x](https://example.com/x.png)" };
function verificationFixture(contents: typeof expected[], observed = false, userId = "123", readDelayMs = 0) {
  let reads = 0, closed = false;
  const navigations: string[] = [];
  const context = { closed: false, storageState: async () => ({ cookies: [], origins: [] }) } as unknown as Browser;
  const source = {
    setDefaultTimeout() {}, setDeadline() {}, refreshUrl: async () => {}, url: () => target,
    responsesSince: async () => observed ? [new Response("new", { method: "POST", status: 200,
      url: "https://bizapi.csdn.net/blog-console-api/v3/mdeditor/saveArticle", responseBody: '{"code":200,"data":{"article_id":123}}' })] : [],
    waitForTimeout: async () => new Promise(resolve => setTimeout(resolve, 1)),
  } as unknown as Page;
  const reader = {
    setDefaultTimeout() {}, setDeadline() {}, goto: async (url: string) => {
      assert.ok(url === target || url === "https://mp.csdn.net/");
      if (url === target) navigations.push(url);
    },
    url: () => target, waitForTimeout: source.waitForTimeout,
    evaluate: async (fn: Function) => {
      if (fn.toString().includes("get-user-info")) return { status: "authenticated", userId };
      if (readDelayMs) await new Promise(resolve => setTimeout(resolve, readDelayMs));
      return contents[Math.min(reads++, contents.length - 1)];
    },
  } as unknown as Page;
  const factory = (async (_: unknown, headless: boolean) => {
    assert.equal(headless, true);
    const browser = { newPage: async () => reader, close: async () => { closed = true; } } as unknown as Browser;
    return { browser, context: browser };
  }) as typeof createBrowser;
  return { source, context, factory, navigations, closed: () => closed };
}

test("autosave without an explicit save button is verified by fresh-session readback", async () => {
  const absent = { first() {return this;}, count: async () => 0, filter() { return this; } };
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
  for (const url of ["https://editor.csdn.net/md/?not_checkout=1", "https://editor.csdn.net.evil.test/md/?articleId=123", "http://editor.csdn.net/md/?articleId=123", "https://blog.csdn.net/a/article/details/123"]) {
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
  const locator = { first() { return this; }, nth() { return this; }, filter() { return this; }, count: async () => 1, isVisible: async () => true,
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
test("body write failure never appends or retries", async () => {
  let writes = 0;
  const input = {count: async () => 1, isVisible: async () => true, evaluate: async () => {writes++;}};
  await assert.rejects(fillBody({locator: () => input, keyboard:{insertText:async()=>{writes++;}},
    evaluate: async () => ({title:'Title',body:'partial'}), waitForTimeout: async () => {}} as unknown as Page, 'body', 1), /核对失败/);
  assert.equal(writes, 1);
});
test("upload evidence validates host, status, business code and unique URL", () => {
  const url = 'https://bizapi.csdn.net/image/upload';
  const payload = {code: 200, data: {url: 'https://i-blog.csdnimg.cn/direct/a.png'}};
  assert.equal(uploadedImageUrl(url, 200, payload), payload.data.url);
  assert.equal(uploadedImageUrl(url, 500, payload), undefined);
  assert.equal(uploadedImageUrl('https://bizapi.csdn.net.evil.test/image/upload', 200, payload), undefined);
  assert.equal(uploadedImageUrl(url, 200, {...payload, code: 500}), undefined);
  assert.equal(uploadedImageUrl(url, 200, {...payload, url: 'https://i-blog.csdnimg.cn/direct/b.png'}), undefined);
  assert.equal(uploadedImageUrl(url, 200, {data: {url: 'https://csdnimg.cn.evil.test/a.png'}}), undefined);
});
test("unconfirmed upload stops the queue, preventing late responses from replacing the next file", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jacob-upload-test-"));
  try {
    for (const name of ["a.png", "b.png"]) fs.writeFileSync(path.join(dir, name), "fixture");
    let uploads = 0;
    const input = { count: async () => 1, nth() { return this; }, setInputFiles: async () => { uploads++; } };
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
    const input = { count: async () => 1, nth() { return this; }, setInputFiles: async () => { uploads++; } };
    const response = new Response("upload", { method: "POST", status: 200, url: "https://bizapi.csdn.net/image/upload",
      responseBody: '{"code":200,"data":{"url":"https://i-blog.csdnimg.cn/direct/asset.png"}}' });
    const page = { evaluate: async () => [0], locator: () => input, responseBaseline: async () => new Set(),
      waitForResponse: async (predicate: (r: Response) => Promise<boolean>) => {
        assert.equal(await predicate(response), true); return response;
      } } as unknown as Page;
    const markdown = '```md\n![x](./a(b).png)\n```\n\n![x](./a(b).png "title")\n\n![ref][photo]\n\n[photo]: ./a(b).png "ref title"';
    const result = await uploadImagesInMarkdown(page, markdown, dir, 100);
    assert.equal(uploads, 1);
    assert.deepEqual(result.warnings, []);
    assert.ok(result.markdown.startsWith('```md\n![x](./a(b).png)\n```'));
    assert.match(result.markdown, /\]\(https:\/\/i-blog\.csdnimg\.cn\/.* "title"\)/);
    assert.match(result.markdown, /!\[ref\]\(https:\/\/i-blog\.csdnimg\.cn\/.* "ref title"\)/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test("ambiguous body upload inputs are not guessed or used", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jacob-upload-controls-"));
  try {
    fs.writeFileSync(path.join(dir, "a.png"), "fixture");
    const page = { locator: () => ({count: async () => 2}) } as unknown as Page;
    const markdown = "![a](./a.png)";
    const result = await uploadImagesInMarkdown(page, markdown, dir, 100);
    assert.equal(result.markdown, markdown);
    assert.match(result.warnings[0], /不唯一/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("save response ID permits readback while source remains new editor", async () => {
  const f = verificationFixture([expected], true);
  f.source.url = () => 'https://editor.csdn.net/md/?not_checkout=1';
  const result = await confirmDraft(f.source, f.context, '123', expected, new Set(), 100, f.factory);
  assert.equal(result.editorUrl, target);
  assert.equal(result.verification.bodyMatches, true);
});
test("conflicting response and editor draft IDs stop without another write", async () => {
  const f = verificationFixture([expected], true);
  f.source.url = () => 'https://editor.csdn.net/md/?articleId=456';
  const result = await confirmDraft(f.source, f.context, '123', expected, new Set(), 100, f.factory);
  assert.match(result.message!, /地址发生变化/);
  assert.equal(f.navigations.length, 0);
});

test('CSDN EOF serialization is explicit and never trims authored whitespace', async () => {
  const {editorMarkdown, isReplaceableInitialEditor} = await import('./csdn-publisher.js');
  assert.equal(editorMarkdown(''), '\n');
  assert.equal(editorMarkdown('a'), 'a\n');
  assert.equal(editorMarkdown('a\n\n'), 'a\n\n');
  assert.equal(editorMarkdown('a \r\n'), 'a \n');
  assert.equal(isReplaceableInitialEditor({title:'【无标题】', body:'# 欢迎使用Markdown编辑器\nUser content'}), false);
  assert.equal(isReplaceableInitialEditor({title:'【无标题】', body:'\n'}), true);
});

test('fresh draft readback excludes the editor origin cache but keeps login state', async () => {
  const {readbackState} = await import('./draft.js');
  const auth = {origin:'https://passport.csdn.net', localStorage:[{name:'fixture',value:'auth'}]};
  const state = {cookies:[],origins:[auth,{origin:'https://editor.csdn.net',localStorage:[{name:'draft',value:'unsaved'}]}]};
  assert.deepEqual(readbackState(state).origins, [auth]);
  assert.equal(state.origins.length, 2);
});

test("matching content arriving after the verification deadline is not success", async () => {
  const f = verificationFixture([expected], true, "123", 30);
  const result = await confirmDraft(f.source, f.context, "123", expected, new Set(), 10, f.factory);
  assert.equal(result.verification.bodyMatches, false);
  assert.match(result.message!, /核验超时/);
  assert.equal(f.closed(), true);
});

test("expired verification never starts a new reader browser", async () => {
  const f = verificationFixture([expected]);
  f.source.refreshUrl = async () => { await new Promise(resolve => setTimeout(resolve, 30)); };
  const result = await confirmDraft(f.source, f.context, "123", expected, new Set(), 10, f.factory);
  assert.match(result.message!, /核验超时/);
  assert.deepEqual(f.navigations, []);
});

test("drag uploads preserve MIME metadata for every accepted image extension", async () => {
  const {imageMimeType} = await import("./images.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "csdn-mime-test-"));
  try {
    const formats: Record<string, string> = {png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg",
      gif:"image/gif", webp:"image/webp", avif:"image/avif", bmp:"image/bmp", svg:"image/svg+xml"};
    for (const [ext, mime] of Object.entries(formats)) {
      const file = `image.${ext.toUpperCase()}`;
      fs.writeFileSync(path.join(dir, file), ext === "svg" ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : "fixture");
      let captured: {mime: string; name: string; b64: string} | undefined;
      const response = new Response("upload", {method:"POST", status:200, url:"https://bizapi.csdn.net/image/upload",
        responseBody:'{"code":200,"data":{"url":"https://i-blog.csdnimg.cn/direct/fixture.png"}}'});
      const page = {
        locator: (selector: string) => ({count: async () => selector.includes("uploadPicture") ? 0 : 1}),
        responseBaseline: async () => new Set(), waitForResponse: async () => response,
        evaluate: async (_: Function, arg: typeof captured) => { captured = arg; },
      } as unknown as Page;
      const result = await uploadImagesInMarkdown(page, `![x](./${file})`, dir, 100);
      assert.equal(captured?.mime, mime);
      assert.equal(captured?.name, file);
      assert.equal(Buffer.from(captured!.b64, "base64").toString(), fs.readFileSync(path.join(dir, file), "utf8"));
      assert.deepEqual(result.warnings, []);
      assert.equal(imageMimeType(file), mime);
    }
    assert.equal(imageMimeType("private.env"), undefined);
  } finally { fs.rmSync(dir, {recursive:true, force:true}); }
});
