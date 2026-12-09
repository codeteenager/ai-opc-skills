import test from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright";
import { PLATFORM } from "./common.js";
const module = await import(`./${PLATFORM}-publisher.js`);
const save = PLATFORM === "juejin" ? module.clickSaveDraft : module.submitDraft;
function fakePage(confirm: boolean) {
  let clicks = 0; let observing = false; let resolve: (value: unknown) => void; let reject: (reason: Error) => void;
  let predicate: (response: unknown) => Promise<boolean>;
  const response = {
    request: () => ({ method: () => "POST" }), ok: () => true, status: () => 200,
    url: () => PLATFORM === "juejin" ? "https://api.juejin.cn/content_api/v1/article_draft/update" : "https://bizapi.csdn.net/blog-console-api/v3/mdeditor/saveArticle",
    headers: () => ({ "content-type": "application/json" }),
    json: async () => confirm ? (PLATFORM === "juejin" ? { err_no: 0 } : { code: 200, data: { article_id: 123 } }) : { err_no: 1, code: 500 },
  };
  const locator = {
    first() { return this; }, filter() { return this; }, count: async () => 1, isVisible: async () => true,
    click: async () => {
      assert.equal(observing, true, "must observe before clicking"); clicks++;
      if (await predicate(response)) resolve(response); else reject(new Error("timeout"));
    },
  };
  const page = {
    getByRole: (_: string, options: { name: RegExp }) => { assert.equal(options.name.test("正式发布"), false); return locator; },
    locator: () => locator,
    waitForResponse: (fn: typeof predicate) => { observing = true; predicate = fn; return new Promise((yes, no) => { resolve = yes; reject = no; }); },
  };
  return { page: page as unknown as Page, clicks: () => clicks };
}
test("draft save observes before clicking and confirms business success", async () => {
  const fake = fakePage(true); const result = await save(fake.page, 20);
  assert.equal(typeof result === "boolean" ? result : result.success, true);
  assert.equal(fake.clicks(), 1);
});
test("unconfirmed draft stops after one click, never retries or claims success", async () => {
  const fake = fakePage(false); const result = await save(fake.page, 20);
  assert.equal(typeof result === "boolean" ? result : result.success, false);
  assert.equal(fake.clicks(), 1);
});
