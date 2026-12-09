import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createBrowser } from "./agent-browser.js";
import { fillTitle, fillBody } from "./juejin-publisher.js";
import { readEditorContent, waitForEditor } from "./draft.js";
import { findLoginQr, readLoginQrState } from "./login.js";

// Opt-in native CLI smoke test: only localhost, no account or platform writes.
test("native headless CLI: editor replacement, autosave capture, long text and QR identity", {
  timeout: 120000,
}, async () => {
  let persisted = { title: "", body: "" };
  const server = http.createServer((request, response) => {
    if (request.url === "/save") {
      let body = "";
      request.on("data", chunk => { body += chunk; });
      request.on("end", () => {
        persisted = JSON.parse(body);
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end('{"err_no":0}');
      });
    } else {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(`<!doctype html><meta charset="utf-8">
        <input placeholder="请输入文章标题">
        <div class="CodeMirror" style="width:600px;height:150px"></div>
        <textarea data-testid="markdown-editor" style="display:none"></textarea>
        <div class="auth-modal-box"><span>扫码登录</span>
          <div class="auth-qrcode"><canvas width="80" height="80"></canvas></div>
          <span id="qr-status">点击刷新</span></div>
        <script>
          const title = document.querySelector('input');
          title.value = ${JSON.stringify(persisted.title).replace(/</g, "\\u003c")};
          const mirror = document.querySelector('.CodeMirror');
          let text = ${JSON.stringify(persisted.body).replace(/</g, "\\u003c")};
          const save = () => fetch('/save', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({title:title.value,body:text})});
          title.addEventListener('input', save);
          mirror.CodeMirror = {getValue:()=>text,setValue:value=>{text=value;void save();}};
          const canvas = document.querySelector('canvas'); canvas.getContext('2d').fillRect(0,0,20,20);
        </script>`);
    }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  let original: Awaited<ReturnType<typeof createBrowser>> | undefined;
  let reader: Awaited<ReturnType<typeof createBrowser>> | undefined;
  try {
    original = await createBrowser(undefined, true);
    const page = await original.context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await waitForEditor(page, 5000);
    const baseline = await page.responseBaseline();
    await fillTitle(page, "--json 中文");
    await fillBody(page, "Final body --json 中文.");
    assert.deepEqual(await readEditorContent(page), { title: "--json 中文", body: "Final body --json 中文." });
    const save = await page.waitForResponse(async response => response.ok() && (await response.json()).err_no === 0,
      { timeout: 5000, baseline, filter: response => response.url().endsWith("/save") });
    assert.equal(save.request().method(), "POST");
    reader = await createBrowser(await original.context.storageState(), true);
    const readPage = await reader.context.newPage();
    await readPage.goto(url, { waitUntil: "domcontentloaded" });
    await waitForEditor(readPage, 5000);
    assert.deepEqual(await readEditorContent(readPage), { title: "--json 中文", body: "Final body --json 中文." });

    assert.ok(await findLoginQr(page));
    const qr = await readLoginQrState(page);
    assert.equal(qr.status, "ready", "permanent refresh label alone is not an expiry");
    await page.evaluate(() => { document.querySelector("canvas")!.getContext("2d")!.fillRect(30, 30, 20, 20); });
    const next = await readLoginQrState(page);
    assert.notEqual(next.fingerprint, qr.fingerprint);
    await page.evaluate(() => { document.getElementById("qr-status")!.textContent = "二维码已过期"; });
    assert.equal((await readLoginQrState(page)).status, "expired");
    await page.evaluate(() => { document.getElementById("qr-status")!.style.display = "none"; });
    assert.equal((await readLoginQrState(page)).status, "ready", "hidden stale text is ignored");

    await page.evaluate(() => {
      document.querySelector(".CodeMirror")!.remove();
      const body = document.querySelector<HTMLTextAreaElement>('textarea[data-testid="markdown-editor"]')!;
      body.style.display = "block"; body.value = "old body that must not survive";
    });
    const long = "--json 中文正文\n".repeat(6000);
    await fillBody(page, long);
    assert.equal((await readEditorContent(page))!.body, long);
  } finally {
    await Promise.allSettled([reader?.browser.close(), original?.browser.close()]);
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
