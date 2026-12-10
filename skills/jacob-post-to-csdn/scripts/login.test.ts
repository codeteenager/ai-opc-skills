import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { inspectLogin, ensureAuthenticated, fileFingerprint, writeStateAtomic, findLoginQr, stateOutputPath } from "./login.js";
import { findAuthFile, parsePostCliArgs } from "./common.js";
import { parseLoginArgs } from "./login-cli.js";
import type { Page } from "./agent-browser.js";

function probe(response: unknown, httpStatus = 200, host = "csdn.net") {
  return { evaluate: async (fn: Function) => vm.runInNewContext(`(${fn.toString()})()`, {
    __name: (fn: Function) => fn, location: { hostname: host }, setTimeout, clearTimeout, AbortController,
    fetch: async () => ({ status: httpStatus, ok: httpStatus < 400, json: async () => response }),
  }) } as unknown as Page;
}
test("login requires current-user identity, not page headings or nonempty cookies", async () => {
  assert.equal((await inspectLogin(probe({ code: 200, data: { userName: "123" } }))).status, "authenticated");
  assert.equal((await inspectLogin(probe({ code: 40001, data: null }))).status, "unauthenticated");
  assert.equal((await inspectLogin(probe({ code: 200, data: { userName: 0 } }))).status, "unknown");
  assert.equal((await inspectLogin(probe({ code: 500, msg: "参数错误" }))).status, "unknown");
  assert.equal((await inspectLogin(probe({}, 403))).status, "blocked");
  assert.equal((await inspectLogin(probe({}, 503))).status, "unknown");
  assert.equal((await inspectLogin(probe({}, 200, "csdn.net.evil.test"))).status, "unknown");
});
test("missing default state is allowed, explicitly broken state is not ignored", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jacob-login-test-"));
  try {
    assert.equal(findAuthFile(undefined, undefined, [dir]), undefined);
    assert.throws(() => findAuthFile(undefined, path.join(dir, "missing.json"), [dir]));
    assert.throws(() => findAuthFile("a", "b", [dir]));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test("login CLI is non-TTY/headless and validates finite waiting options", () => {
  assert.equal(parseLoginArgs([]).loginTimeoutMs, 180000);
  assert.throws(() => parseLoginArgs(["--headful"]), /无头/);
  for (const flag of ["--login-timeout", "--timeout"]) {
    assert.throws(() => parseLoginArgs([flag, "0"]));
    assert.throws(() => parseLoginArgs([flag]));
  }
  const opts = parsePostCliArgs(["--file", "a.md", "--login-timeout", "60000", "--qr-output", "/tmp/qr.png"]);
  assert.equal(opts.headless, true);
  assert.equal(opts.loginTimeoutMs, 60000);
});
test("QR discovery ignores app-download and non-login dialogs", async () => {
  const page = { evaluate: async (fn: Function) => vm.runInNewContext(`(${fn.toString()})()`, {
    __name: (fn: Function) => fn, location: {hostname: "passport.csdn.net", pathname: "/login"}, document: { querySelectorAll: () => [] },
  }) } as unknown as Page;
  assert.equal(await findLoginQr(page), null);
});

function fakeFlow(mode: "success" | "timeout" | "blocked" | "authenticated" | "refresh" | "unchanged" | "scanned") {
  let captured = false, probes = 0, captures = 0, generation = 1, expired = false, scanned = false, clicks = 0;
  const locator = {
    first: () => locator, getByText: () => locator,
    isVisible: async () => true, click: async () => {
      clicks++;
      if (mode !== "unchanged") { generation++; expired = false; }
    },
    screenshot: async (file: string) => { fs.writeFileSync(file, "fixture QR"); captured = true; captures++; },
  };
  const page = {
    evaluate: async (fn: Function) => {
      if (fn.toString().includes("get-user-info")) {
        probes++;
        if ((mode === "refresh" || mode === "unchanged") && captures === 1) expired = true;
        if (mode === "scanned" && captures > 0) scanned = true;
        return mode === "blocked" ? { status: "blocked", message: "blocked" }
          : mode === "authenticated" || (mode === "success" && captured) || (mode === "refresh" && captures >= 2) || (mode === "scanned" && probes >= 4)
            ? { status: "authenticated", userId: "123" } : { status: "unauthenticated" };
      }
      if (fn.toString().includes("canvas.toDataURL")) return { status: expired ? "expired" : scanned ? "scanned" : "ready", fingerprint: `qr-${generation}` };
      if (fn.toString().includes("data-jacob-login-qr")) return "[data-jacob-login-qr='true']";
      return false;
    },
    url: () => "https://passport.csdn.net/login", locator: () => locator,
    waitForTimeout: async () => {},
  } as unknown as Page;
  return { page, captured: () => captured, probes: () => probes, clicks: () => clicks };
}
test("QR is emitted while the same session waits, then removed on successful scan", async () => {
  const flow = fakeFlow("success");
  let emitted = false, qrPath = "";
  const result = await ensureAuthenticated(flow.page, { timeoutMs: 1000, loginTimeoutMs: 1000, onQr(event) {
    emitted = true; qrPath = event.qrPath;
    assert.equal(fs.readFileSync(qrPath, "utf8"), "fixture QR");
    assert.equal(fs.statSync(qrPath).mode & 0o777, 0o600);
    assert.equal(flow.probes(), 1);
  } });
  assert.equal(emitted, true);
  assert.deepEqual(result, { userId: "123", loginPerformed: true });
  assert.equal(fs.existsSync(qrPath), false);
});
test("already logged-in and blocked states never show a QR or create a login session", async () => {
  const yes = fakeFlow("authenticated");
  assert.equal((await ensureAuthenticated(yes.page, { timeoutMs: 1000 })).loginPerformed, false);
  assert.equal(yes.captured(), false);
  const blocked = fakeFlow("blocked");
  await assert.rejects(ensureAuthenticated(blocked.page, { timeoutMs: 1000 }), /blocked/);
  assert.equal(blocked.captured(), false);
});
test("scan timeout cleans the QR and never reports authenticated", async () => {
  const flow = fakeFlow("timeout");
  let qrPath = "";
  await assert.rejects(ensureAuthenticated(flow.page, { timeoutMs: 1000, loginTimeoutMs: 10, onQr(e) { qrPath = e.qrPath; } }), /超时/);
  assert.equal(fs.existsSync(qrPath), false);
});
test("expired QR refreshes only its dialog control and emits a new path after QR identity changes", async () => {
  const flow = fakeFlow("refresh");
  const events: Array<{ qrPath: string; refreshed: boolean }> = [];
  const result = await ensureAuthenticated(flow.page, { timeoutMs: 1000, loginTimeoutMs: 1000,
    onQr(e) { events.push(e); } });
  assert.equal(result.loginPerformed, true);
  assert.deepEqual(events.map(e => e.refreshed), [false, true]);
  assert.notEqual(events[0].qrPath, events[1].qrPath);
  assert.equal(fs.existsSync(events[1].qrPath), false);
  assert.equal(fs.existsSync(events[0].qrPath), false);
});
test("unchanged QR after refresh is not emitted again or counted as multiple expiries", async () => {
  const flow = fakeFlow("unchanged");
  const paths: string[] = [];
  await assert.rejects(ensureAuthenticated(flow.page, { timeoutMs: 20, loginTimeoutMs: 50,
    onQr(e) { paths.push(e.qrPath); } }), /未取得可确认的新二维码/);
  assert.equal(flow.clicks(), 1);
  assert.equal(paths.length, 1);
  assert.equal(fs.existsSync(paths[0]), false);
});
test("scan progress is emitted once but only account identity confirms login", async () => {
  const flow = fakeFlow("scanned");
  const statuses: string[] = [];
  await ensureAuthenticated(flow.page, { timeoutMs: 100, loginTimeoutMs: 100,
    onProgress(e) { statuses.push(e.status); } });
  assert.deepEqual(statuses, ["scanned", "confirmed", "closed"]);
  assert.equal(flow.probes(), 4);
});
test("state writes are private, atomic and refuse detected concurrent edits or symlinks", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jacob-state-test-"));
  const file = path.join(dir, "storageState.json");
  const state = { cookies: [], origins: [] };
  try {
    writeStateAtomic(file, state, undefined);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    const expected = fileFingerprint(file);
    fs.writeFileSync(file, '{"newer":"state"}');
    assert.throws(() => writeStateAtomic(file, state, expected), /其他流程/);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { newer: "state" });
    const link = path.join(dir, "link.json"); fs.symlinkSync(file, link);
    assert.throws(() => writeStateAtomic(link, state, undefined), /符号链接/);
    assert.equal(stateOutputPath({ kind: "storage-state", path: file }), file);
    assert.notEqual(stateOutputPath({ kind: "cookie", path: file }), file);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('authenticated toolbar profile without userName requires current-navigation creator identity', async () => {
  const {Response} = await import('./agent-browser.js');
  const page = probe({code:200,data:{nickName:'显示昵称'}});
  page.navigationBaseline = new Set(['previous-account']);
  page.responsesSince = async (baseline, filter) => {
    assert.deepEqual([...baseline], ['previous-account']);
    const valid = new Response('current', {method:'GET',status:200,url:'https://bizapi.csdn.net/blog-console-api/v1/user/info',responseBody:'{"code":200,"data":{"username":"codeteenager"}}'});
    assert.equal(filter!(valid), true);
    assert.equal(filter!(new Response('spoof', {method:'GET',url:'https://bizapi.csdn.net.evil.test/blog-console-api/v1/user/info'})), false);
    assert.equal(filter!(new Response('admin', {method:'GET',url:'https://bizapi.csdn.net/blog-console-api/v1/user/info?muser=other'})), false);
    return [valid];
  };
  assert.deepEqual(await inspectLogin(page), {status:'authenticated',userId:'codeteenager'});
  page.responsesSince = async () => [];
  assert.equal((await inspectLogin(page)).status, 'unknown');
});
test('account identity is not inferred from nickName or stale responses without a navigation baseline', async () => {
  assert.equal((await inspectLogin(probe({code:200,data:{nickName:'codeteenager'}}))).status, 'unknown');
});
