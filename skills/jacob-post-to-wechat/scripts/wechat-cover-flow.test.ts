import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate as immediate } from "node:timers/promises";
import vm from "node:vm";
import { coverAssetKey, selectWechatTab, setCoverFromFile } from "./wechat-article.ts";
import type { CdpConnection, ChromeSession } from "./cdp.ts";

interface Scenario {
  nextDisabled?: boolean;
  nextAriaDisabled?: boolean;
  confirmDisabled?: boolean;
  confirmEnableDelay?: number;
  uploadError?: boolean;
  staleCover?: boolean;
  keepCropOpen?: boolean;
  keepPickerOpen?: boolean;
  hiddenDuplicates?: boolean;
  missingInput?: boolean;
  noCrop?: boolean;
  initiallyEmpty?: boolean;
  sameAsset?: boolean;
  missingUploadEvidence?: boolean;
  unrelatedThumbnail?: boolean;
  resizedAsset?: boolean;
  twoCropSteps?: boolean;
  ambiguousUpload?: boolean;
  localPreview?: boolean;
  uploadByAttribute?: boolean;
}

interface MockElement {
  nodeType: number;
  tagName?: string;
  src?: string;
  innerText?: string;
  textContent?: string;
  style: { backgroundImage: string };
  getBoundingClientRect(): { x: number; y: number; width: number; height: number };
  scrollIntoView(): void;
  getAttribute(name: string): string | null;
  querySelector(selector: string): MockElement | null;
  querySelectorAll(selector: string): MockElement[];
  click(): void;
}

function mockCoverSession(options: Scenario = {}) {
  const calls: { method: string; params: Record<string, unknown>; sessionId?: string }[] = [];
  const state = {
    pickerOpen: false,
    cropOpen: false,
    cropOpenedAt: 0,
    background: options.initiallyEmpty ? "none" : 'url("https://images.example/old-cover.png")',
    nextClicks: 0,
    confirmClicks: 0,
    cropStep: 1,
    observerDisconnects: 0,
  };
  function element(visible: () => boolean = () => true): MockElement {
    return {
      nodeType: 1,
      style: { backgroundImage: "none" },
      getBoundingClientRect: () => ({ x: 10, y: 10, width: visible() ? 100 : 0, height: visible() ? 100 : 0 }),
      scrollIntoView() {},
      getAttribute: (_name: string): string | null => null,
      querySelector: (_selector: string): MockElement | null => null,
      querySelectorAll: (_selector: string): MockElement[] => [],
      click() {},
    };
  }
  const thumbnail = element();
  Object.defineProperty(thumbnail.style, "backgroundImage", { get: () => state.background });
  const coverArea = { ...element(), querySelectorAll: () => [thumbnail] };
  const coverBox = element();
  const input = element();
  const library = { ...element(), click() { state.pickerOpen = true; } };
  const menu = { ...element(), querySelector: () => library };
  const uploadedUrl = options.sameAsset ? "https://images.example/old-cover.png"
    : options.resizedAsset ? "https://mmbiz.qpic.cn/mmbiz_png/asset-123/0?wx_fmt=png" : "https://images.example/new-cover.png";
  function applyCover() {
    if (!options.staleCover) {
      const finalUrl = options.unrelatedThumbnail ? "https://images.example/unrelated-cover.png"
        : options.resizedAsset ? "https://mmbiz.qpic.cn/mmbiz_png/asset-123/640?wx_fmt=png&crop=1" : uploadedUrl;
      state.background = `url("${finalUrl}")`;
    }
  }
  const next = {
    ...element(() => state.pickerOpen),
    textContent: "下一步",
    className: "btn",
    disabled: !!options.nextDisabled,
    getAttribute: (name: string) => name === "aria-disabled" && options.nextAriaDisabled ? "true" : null,
    click() {
      state.nextClicks += 1;
      if (this.disabled || options.nextAriaDisabled) return;
      state.pickerOpen = !!options.keepPickerOpen;
      state.cropOpen = !options.noCrop;
      state.cropOpenedAt = Date.now();
      if (options.noCrop) applyCover();
    },
  };
  const confirm = {
    ...element(() => state.cropOpen),
    textContent: "确认",
    className: "btn",
    get disabled() {
      return !!options.confirmDisabled || Date.now() - state.cropOpenedAt < (options.confirmEnableDelay || 0);
    },
    click() {
      state.confirmClicks += 1;
      if (this.disabled) return;
      if (options.twoCropSteps && state.cropStep === 1) { state.cropStep = 2; return; }
      applyCover();
      state.cropOpen = !!options.keepCropOpen;
    },
  };
  const picker = {
    ...element(() => state.pickerOpen),
    querySelector: () => options.missingInput ? null : input,
    querySelectorAll: () => [next],
  };
  const crop = {
    ...element(() => state.cropOpen),
    get innerText() { return `Crop step ${state.cropStep}`; },
    querySelectorAll: (selector: string) => selector === "button" ? [confirm] : [],
  };
  const hidden = element(() => false);
  const toast = { ...element(), innerText: "上传失败" };
  const document = {
    querySelector(selector: string) { return this.querySelectorAll(selector)[0] || null; },
    querySelectorAll(selector: string): MockElement[] {
      if (selector.includes(",")) return [picker, crop];
      if (selector === ".setting-group__cover_area") return [coverArea];
      if (selector.includes(".select-cover__btn")) return [coverBox];
      if (selector === ".pop-opr__group.js_cover_opr") return [menu];
      if (selector === ".weui-desktop-dialog_img-picker") return options.hiddenDuplicates ? [hidden, picker] : [picker];
      if (selector === ".cover-edit-dialog") return options.hiddenDuplicates ? [hidden, crop] : [crop];
      if (selector === ".weui-desktop-toast") return options.uploadError ? [toast] : [];
      return [];
    },
  };
  type Mutation = { type: string; target?: MockElement; addedNodes: MockElement[] };
  let mutationCallback: ((records: Mutation[]) => void) | undefined;
  class MockMutationObserver {
    constructor(callback: (records: Mutation[]) => void) { mutationCallback = callback; }
    observe() {}
    disconnect() { mutationCallback = undefined; state.observerDisconnects += 1; }
  }
  const browserWindow: Record<string, unknown> = {};
  const context = vm.createContext({
    document,
    window: browserWindow,
    Date,
    MutationObserver: MockMutationObserver,
    getComputedStyle: (el: ReturnType<typeof element>) => ({
      backgroundImage: el.style.backgroundImage,
      display: "block",
      visibility: "visible",
    }),
  });
  const cdp = {
    async send(method: string, params: Record<string, unknown>, settings?: { sessionId?: string }) {
      calls.push({ method, params, sessionId: settings?.sessionId });
      if (method === "Runtime.evaluate") {
        assert.equal(typeof params.expression, "string");
        const value: unknown = vm.runInContext(params.expression as string, context);
        if (!params.returnByValue) return { result: value === input ? { objectId: "cover-input" } : {} };
        return { result: { value: value === undefined ? undefined : JSON.parse(JSON.stringify(value)) } };
      }
      if (method === "DOM.setFileInputFiles" && !options.missingUploadEvidence) {
        const image = { ...element(), tagName: "IMG", src: uploadedUrl };
        mutationCallback?.([options.uploadByAttribute ? {
          type: "attributes", target: image, addedNodes: [],
        } : {
          type: "childList", addedNodes: [
            image,
            ...(options.localPreview ? [{ ...element(), tagName: "IMG", src: "blob:https://mp.weixin.qq.com/preview" }] : []),
            ...(options.ambiguousUpload ? [{ ...element(), tagName: "IMG", src: "https://images.example/another-upload.png" }] : []),
          ],
        }]);
      }
      return {};
    },
  } as unknown as CdpConnection;
  const session: ChromeSession = { cdp, targetId: "editor-tab", sessionId: "editor-session" };
  return { session, state, calls, browserWindow };
}

async function runCover(t: TestContext, scenario: Scenario) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  const mock = mockCoverSession(scenario);
  let settled = false;
  let error: unknown;
  const task = setCoverFromFile(mock.session, "/tmp/cover.png").then(
    () => { settled = true; },
    reason => { settled = true; error = reason; },
  );
  for (let tick = 0; tick < 200 && !settled; tick += 1) {
    await immediate();
    t.mock.timers.tick(500);
  }
  assert.ok(settled, "cover operation must finish within its bounded waits");
  await task;
  assert.equal(mock.browserWindow.__jacobWechatCoverUpload, undefined, "upload observer must always be removed");
  assert.equal(mock.state.observerDisconnects, 1);
  return { ...mock, error, elapsed: Date.now() };
}

test("cover upload applies a new thumbnail, closes dialogs, and targets the editor file input", async t => {
  const { error, state, calls } = await runCover(t, {});
  assert.equal(error, undefined);
  assert.equal(state.background, 'url("https://images.example/new-cover.png")');
  assert.equal(state.cropOpen || state.pickerOpen, false);
  assert.equal(state.confirmClicks, 1);
  const upload = calls.find(call => call.method === "DOM.setFileInputFiles");
  assert.deepEqual(upload?.params, { files: ["/tmp/cover.png"], objectId: "cover-input" });
  assert.equal(upload?.sessionId, "editor-session");
  assert.equal(calls.some(call => call.method === "Input.dispatchKeyEvent"), false);
});

test("cover upload also succeeds when there was no previous thumbnail", async t => {
  const { error } = await runCover(t, { initiallyEmpty: true });
  assert.equal(error, undefined);
});

for (const [name, scenario] of [
  ["native disabled", { nextDisabled: true }],
  ["aria-disabled", { nextAriaDisabled: true }],
] as const) {
  test(`cover upload never clicks a ${name} Next button`, async t => {
    const { error, state } = await runCover(t, scenario);
    assert.match(String(error), /Cover upload did not complete/);
    assert.equal(state.nextClicks, 0);
    assert.equal(state.confirmClicks, 0);
  });
}

test("cover upload fails on visible upload errors even if Next is enabled", async t => {
  const { error, state } = await runCover(t, { uploadError: true });
  assert.match(String(error), /Cover upload failed: 上传失败/);
  assert.equal(state.nextClicks, 0);
});

test("an unchanged old cover cannot satisfy replacement verification", async t => {
  const { error } = await runCover(t, { staleCover: true });
  assert.match(String(error), /Cover upload did not take effect/);
});

for (const [name, scenario] of [
  ["crop", { keepCropOpen: true }],
  ["picker", { keepPickerOpen: true }],
] as const) {
  test(`a new thumbnail is insufficient while the ${name} dialog remains open`, async t => {
    const { error } = await runCover(t, scenario);
    assert.match(String(error), /dialog still open/);
  });
}

test("disabled crop confirmation is not clicked or treated as successful", async t => {
  const { error, state } = await runCover(t, { confirmDisabled: true });
  assert.match(String(error), /Cover upload did not take effect/);
  assert.equal(state.confirmClicks, 0);
});

test("crop confirmation waits for the button to become enabled", async t => {
  const { error, state } = await runCover(t, { confirmEnableDelay: 4000 });
  assert.equal(error, undefined);
  assert.equal(state.confirmClicks, 1);
});

test("visible picker and crop dialogs are found behind hidden duplicate elements", async t => {
  const { error } = await runCover(t, { hiddenDuplicates: true });
  assert.equal(error, undefined);
});

test("missing image-picker input stops before attempting an upload", async t => {
  const { error, calls } = await runCover(t, { missingInput: true });
  assert.match(String(error), /File input not found/);
  assert.equal(calls.some(call => call.method === "DOM.setFileInputFiles"), false);
});

test("a directly applied cover succeeds without a crop dialog", async t => {
  const { error, elapsed } = await runCover(t, { noCrop: true });
  assert.equal(error, undefined);
  assert.ok(elapsed < 15_000, "direct application must not wait for a nonexistent crop dialog");
});

test("re-uploading the same asset succeeds when new upload evidence is recorded", async t => {
  const { error } = await runCover(t, { sameAsset: true });
  assert.equal(error, undefined);
});

test("an unrelated new thumbnail cannot satisfy uploaded asset verification", async t => {
  const { error } = await runCover(t, { unrelatedThumbnail: true });
  assert.match(String(error), /thumbnail does not match uploaded asset/);
});

test("an enabled Next button is insufficient without upload image evidence", async t => {
  const { error, state } = await runCover(t, { missingUploadEvidence: true });
  assert.match(String(error), /no upload image evidence/);
  assert.equal(state.nextClicks, 0);
});

test("multiple observed upload assets stop before selecting an ambiguous image", async t => {
  const { error, state } = await runCover(t, { ambiguousUpload: true });
  assert.match(String(error), /Cover upload is ambiguous/);
  assert.equal(state.nextClicks, 0);
});

test("local previews do not make a single uploaded asset ambiguous", async t => {
  const { error } = await runCover(t, { localPreview: true });
  assert.equal(error, undefined);
});

test("a source attribute update also provides upload image evidence", async t => {
  const { error } = await runCover(t, { uploadByAttribute: true });
  assert.equal(error, undefined);
});

test("confirmation is not repeated while the same crop step remains open", async t => {
  const { error, state } = await runCover(t, { keepCropOpen: true });
  assert.match(String(error), /dialog still open/);
  assert.equal(state.confirmClicks, 1);
});

test("different crop steps each receive one confirmation", async t => {
  const { error, state } = await runCover(t, { twoCropSteps: true });
  assert.equal(error, undefined);
  assert.equal(state.confirmClicks, 2);
});

test("WeChat thumbnail size and crop parameters preserve uploaded asset identity", async t => {
  const { error } = await runCover(t, { resizedAsset: true });
  assert.equal(error, undefined);
  assert.equal(
    coverAssetKey("https://mmbiz.qpic.cn/mmbiz_png/asset-123/0?wx_fmt=png"),
    coverAssetKey("https://mmbiz.qpic.cn/mmbiz_png/asset-123/640?crop=1"),
  );
  assert.notEqual(
    coverAssetKey("https://other.example/mmbiz_png/asset-123/0"),
    coverAssetKey("https://other.example/mmbiz_png/asset-123/640"),
  );
  assert.notEqual(
    coverAssetKey("https://mmbiz.qpic.cn/mmbiz_png/asset-123/0"),
    coverAssetKey("https://mmbiz.qpic.cn/mmbiz_png/another-asset/0"),
  );
});

test("tab selection excludes unrelated, lookalike, malformed, and non-page targets", () => {
  const targets = [
    { targetId: "unrelated", type: "page", url: "https://other.example/cgi-bin/home?token=1" },
    { targetId: "lookalike", type: "page", url: "https://mp.weixin.qq.com.other.example/cgi-bin/home" },
    { targetId: "query", type: "page", url: "https://other.example/?next=https://mp.weixin.qq.com/cgi-bin/home" },
    { targetId: "malformed", type: "page", url: "not a URL" },
    { targetId: "worker", type: "service_worker", url: "https://mp.weixin.qq.com/cgi-bin/home?token=1" },
    { targetId: "article", type: "page", url: "https://mp.weixin.qq.com/cgi-bin/appmsg?token=2" },
    { targetId: "home", type: "page", url: "https://mp.weixin.qq.com/cgi-bin/home?token=2" },
  ];
  assert.equal(selectWechatTab(targets)?.targetId, "home");
  assert.equal(selectWechatTab(targets.slice(0, 5)), undefined);
});

test("tab selection prefers an authenticated page over a home page with no token", () => {
  const home = { targetId: "home", type: "page", url: "https://mp.weixin.qq.com/cgi-bin/home" };
  const editor = { targetId: "editor", type: "page", url: "https://mp.weixin.qq.com/cgi-bin/appmsg?token=2" };
  assert.equal(selectWechatTab([home, editor])?.targetId, "editor");
  assert.equal(selectWechatTab([home])?.targetId, "home");
  assert.equal(selectWechatTab([]), undefined);
});
