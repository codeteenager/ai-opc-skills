import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { setImmediate as immediate } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { pasteBodyImageFromClipboard } from "./wechat-article.ts";
import type { CdpConnection, ChromeSession } from "./cdp.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const articleScript = fs.readFileSync(path.join(__dirname, "wechat-article.ts"), "utf8");

test("browser article paste uses CDP-targeted paste instead of global macOS keystrokes", () => {
  assert.equal(
    articleScript.includes('tell application "System Events" to keystroke "v" using command down'),
    false,
  );
});

test("browser article publishing verifies the title before saving drafts", () => {
  assert.match(articleScript, /verifyTitleUnchangedBeforeSave/);
  assert.match(articleScript, /Title was modified during paste/);
});

test("browser article copies rendered HTML and pastes into the checked body editor", () => {
  assert.match(articleScript, /await copyHtmlFromBrowser\(cdp, effectiveHtmlFile, contentImages\)/);
  assert.match(articleScript, /prepareEditorPasteTarget\(session, 'HTML clipboard paste', \{ clickEditor: true \}\)/);
  assert.match(articleScript, /await pasteFromClipboardInEditor\(session\)/);
  assert.doesNotMatch(articleScript, /insertHtmlIntoEditorFromFile|execCommand\('insertHTML'/);
});

test("browser article body operations target the body ProseMirror, not the title ProseMirror", () => {
  assert.match(articleScript, /BODY_EDITOR_SELECTOR = '\.rich_media_content \.ProseMirror'/);
  assert.doesNotMatch(articleScript, /clickElement\(session, '\\.ProseMirror'\)/);
});

test("browser article reuses the selected account Chrome profile before launching", () => {
  assert.match(articleScript, /await findExistingChromeDebugPort\(profileDir\)/);
});

test("browser article inserts body images through checked clipboard paste and verifies image count", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls: string[] = [];
  let imageCount = 0;
  const cdp = {
    async send(method: string, params: Record<string, unknown>, settings?: { sessionId?: string }) {
      calls.push(method);
      if (method === "Runtime.evaluate") {
        const expression = String(params.expression);
        return { result: { value: expression.includes("ProseMirror-separator") ? imageCount : true } };
      }
      if (method === "Input.dispatchKeyEvent") {
        assert.equal(settings?.sessionId, "body-session");
        assert.equal(params.key, "v");
        if (params.type === "keyDown") {
          assert.deepEqual(params.commands, ["paste"]);
          imageCount += 1;
        }
      }
      return {};
    },
  } as unknown as CdpConnection;
  const session: ChromeSession = { cdp, targetId: "editor", sessionId: "body-session" };
  let done = false;
  const task = pasteBodyImageFromClipboard(session, "body image").finally(() => { done = true; });
  for (let tick = 0; tick < 20 && !done; tick += 1) {
    await immediate();
    t.mock.timers.tick(500);
  }
  assert.ok(done);
  await task;
  assert.equal(imageCount, 1);
  assert.equal(calls.filter(method => method === "Input.dispatchKeyEvent").length, 2);
  assert.equal(calls.includes("DOM.setFileInputFiles"), false);
  assert.ok(calls.indexOf("Runtime.evaluate") < calls.indexOf("Input.dispatchKeyEvent"));
});

test("browser article waits for pasted images before continuing", () => {
  assert.match(articleScript, /waitForBodyImageCount\(session, beforeCount \+ 1\)/);
  assert.match(articleScript, /Image paste failed/);
  assert.doesNotMatch(articleScript, /prepareFallbackWechatBodyImageUpload/);
});

test("browser article waits for a saved draft appmsgid before reporting success", () => {
  assert.match(articleScript, /waitForDraftSaved/);
  assert.match(articleScript, /appmsgid/);
  assert.doesNotMatch(articleScript, /Waiting for save confirmation/);
});
