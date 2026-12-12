import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBrowser } from "./agent-browser.js";
import { editorContent, prepareEditor, submitOnce, verifyInPage, type Post } from "./jike-publisher.js";
import { ensureLogin } from "./login.js";

// Real CLI + native headless Chrome, localhost fixture only. No Jike account or platform writes.
test("native Jike text editor: exact fill, one UI submission, new-session readback", { timeout: 120000 }, async () => {
  let saved: Post | undefined, writes = 0;
  const content = '--json 中文“引号”😄\n\n保留换行和链接 https://example.com/a?x=1&y=2';
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith("/1.0/")) {
      res.setHeader("Content-Type", "application/json");
      if (req.url.startsWith("/1.0/users/profile")) { res.end('{"user":{"username":"fixture-user"}}'); return; }
      if (req.url.startsWith("/1.0/originalPosts/create")) {
        req.setEncoding("utf8"); let body = "";
        req.on("data", data => { body += data; });
        req.on("end", () => {
          writes++; saved = { id: "fixture-post", user: { username: "fixture-user" }, content: JSON.parse(body).content, createdAt: new Date().toISOString() };
          res.end(JSON.stringify({ data: saved }));
        }); return;
      }
      res.end(JSON.stringify({ data: saved })); return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><meta charset="utf-8"><title>Jike local fixture</title>
      <form><div class="content-editor" contenteditable="true" style="white-space:pre-wrap;min-height:200px"></div>
      <section><input placeholder="未选择圈子"></section><button type="submit">发送</button></form>
      <script>
        fetch('/1.0/users/profile');
        if (location.pathname === '/detail') fetch('/1.0/originalPosts/get?id=fixture-post');
        document.querySelector('form').onsubmit = async e => {
          e.preventDefault();
          const root = document.querySelector('.content-editor');
          const content = Array.from(root.childNodes).map(n =>
            n.nodeType === Node.TEXT_NODE ? n.textContent :
              n.childNodes.length === 1 && n.firstChild.tagName === 'BR' ? '' : n.innerText).join('\\n');
          await fetch('/1.0/originalPosts/create', {method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({content})});
        };
      </script>`);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const root = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  let writer: Awaited<ReturnType<typeof createBrowser>> | undefined, reader: typeof writer;
  try {
    writer = await createBrowser(undefined, true); const page = await writer.context.newPage();
    await page.goto(root, { waitUntil: "networkidle" });
    const button = await prepareEditor(page, content);
    const outcome = await submitOnce(page, button, content, "fixture-user", 15000);
    assert.equal(writes, 1); assert.equal(saved!.content, content); assert.equal(outcome.post!.id, "fixture-post");
    reader = await createBrowser(await writer.context.storageState(), true);
    assert.notEqual(writer.browser.session, reader.browser.session);
    const fresh = await reader.context.newPage(); await fresh.goto(`${root}/detail`, { waitUntil: "networkidle" });
    assert.equal(await verifyInPage(fresh, outcome.post!, content, "fixture-user", outcome.since, 15000), true);
    assert.equal(writes, 1);
    // Existing draft, image attachment and selected topic must never reach a send.
    await page.locator(".content-editor").fill("existing");
    await assert.rejects(prepareEditor(page, content), /已有草稿/);
    await page.locator(".content-editor").fill("");
    await page.evaluate(() => {
      const image = document.createElement("img"); image.src = "data:image/png;base64,";
      document.querySelector("form")!.append(image);
    });
    await assert.rejects(prepareEditor(page, content), /附件|预览/);
    assert.equal(writes, 1);
    await page.evaluate(() => {
      const element = document.querySelector(".content-editor") as HTMLElement & { __lexicalEditor?: unknown };
      element.__lexicalEditor = { getEditorState: () => ({
        read: (fn: () => string) => fn(),
        _nodeMap: new Map([["root", { getTextContent: () => "authoritative lexical text" }]]),
      }) };
    });
    assert.equal(await page.locator(".content-editor").evaluate(editorContent), "authoritative lexical text");
  } finally {
    await Promise.allSettled([reader?.browser.close(), writer?.browser.close()]);
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test("native QR wait emits a usable image while running, verifies a new session and cleans up", { timeout: 120000 }, async () => {
  let checks = 0;
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith("/1.0/users/profile")) {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ user: ++checks >= 8 ? { username: "qr-fixture-user" } : null })); return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<!doctype html><canvas role="img" class="_qrCode_fixture" width="128" height="128"></canvas>
      <script>
        const c=document.querySelector('canvas').getContext('2d');c.fillStyle='black';c.fillRect(0,0,128,128);
        const poll=()=>fetch('/1.0/users/profile');poll();setInterval(poll,300);
      </script>`);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const following = `http://127.0.0.1:${(server.address() as { port: number }).port}/login-fixture`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jike-native-login-"));
  const session = await createBrowser(undefined, true);
  const stderr = console.error, images: string[] = [];
  try {
    console.error = message => {
      const event = JSON.parse(String(message));
      if (event.event === "qr-ready") { assert.equal(fs.existsSync(event.qrPath), true); images.push(event.qrPath); }
    };
    const page = await session.context.newPage();
    const outcome = await ensureLogin(page, {
      following, timeoutMs: 15000, loginTimeoutMs: 20000, stateFile: path.join(dir, "storageState.json"),
    });
    assert.equal(outcome.account, "qr-fixture-user"); assert.ok(images.length);
    assert.equal(fs.statSync(path.join(dir, "storageState.json")).mode & 0o777, 0o600);
    assert.ok(images.every(file => !fs.existsSync(file)));
  } finally {
    console.error = stderr; await session.browser.close();
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
