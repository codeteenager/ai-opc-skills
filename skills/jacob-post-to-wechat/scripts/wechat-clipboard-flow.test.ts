import assert from "node:assert/strict";
import test from "node:test";
import { copyHtmlFromBrowser, pasteFromClipboardInEditor } from "./wechat-article.ts";
import type { CdpConnection, ChromeSession } from "./cdp.ts";

function mockSession(ready: boolean) {
  const calls: { method: string; params: any; options: any }[] = [];
  const cdp = {
    async send(method: string, params: any, options: any) {
      calls.push({ method, params, options });
      if (method === "Target.createTarget") return { targetId: "html-tab" };
      if (method === "Target.attachToTarget") return { sessionId: "html-session" };
      if (method === "Runtime.evaluate") {
        return { result: { value: params.expression.includes("return el.tagName") ? "input#title" : ready } };
      }
      return {};
    },
  } as unknown as CdpConnection;
  const session: ChromeSession = { cdp, targetId: "editor-tab", sessionId: "editor-session" };
  return { calls, cdp, session };
}

test("clipboard paste is sent only to the checked editor session", async () => {
  const { calls, session } = mockSession(true);
  await pasteFromClipboardInEditor(session);
  const check = calls.findIndex(call => call.method === "Runtime.evaluate");
  const keys = calls.filter(call => call.method === "Input.dispatchKeyEvent");
  assert.equal(keys.length, 2);
  assert.ok(check < calls.indexOf(keys[0]));
  assert.deepEqual(keys.map(call => call.params.type), ["keyDown", "keyUp"]);
  for (const call of keys) {
    assert.equal(call.params.key, "v");
    assert.equal(call.options.sessionId, "editor-session");
  }
});

test("unsafe body focus prevents paste instead of targeting the title", async () => {
  const { calls, session } = mockSession(false);
  await assert.rejects(pasteFromClipboardInEditor(session), /Body editor is not focused/);
  assert.equal(calls.some(call => call.method === "Input.dispatchKeyEvent"), false);
});

test("HTML copy uses a temporary tab and closes it after targeted copy", async () => {
  const { calls, cdp } = mockSession(true);
  await copyHtmlFromBrowser(cdp, "/tmp/article with spaces.html");
  assert.equal(calls[0].params.url, "file:///tmp/article%20with%20spaces.html");
  const keys = calls.filter(call => call.method === "Input.dispatchKeyEvent");
  assert.equal(keys.length, 2);
  assert.ok(keys.every(call => call.params.key === "c" && call.options.sessionId === "html-session"));
  assert.equal(calls.at(-1)?.method, "Target.closeTarget");
  assert.equal(calls.at(-1)?.params.targetId, "html-tab");
});

test("temporary HTML tab is closed even when attaching fails", async () => {
  const { calls, cdp } = mockSession(true);
  const original = cdp.send.bind(cdp);
  cdp.send = (async (method: string, params: any, options: any) => {
    if (method === "Target.attachToTarget") throw new Error("attach failed");
    return original(method, params, options);
  }) as CdpConnection["send"];
  await assert.rejects(copyHtmlFromBrowser(cdp, "/tmp/article.html"), /attach failed/);
  assert.equal(calls.at(-1)?.method, "Target.closeTarget");
});
