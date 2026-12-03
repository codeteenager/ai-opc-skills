import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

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

test("browser article inserts inline images through checked clipboard paste", () => {
  assert.match(articleScript, /await copyImageToClipboard\(img\.localPath\)/);
  assert.match(articleScript, /prepareEditorPasteTarget\(session, 'inline image paste'\)/);
  assert.doesNotMatch(articleScript, /DOM\.setFileInputFiles|uploadImageThroughFileInput/);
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
