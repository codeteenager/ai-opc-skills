import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { textToWechatHtml, validateImageText } from "./wechat-text.ts";

const scripts = path.dirname(fileURLToPath(import.meta.url));
const api = path.join(scripts, "wechat-api.ts");

function fixture(t: { after: (fn: () => void) => void }): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wechat-literal-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function runApi(dir: string, args: string[], preload?: string) {
  return spawnSync("bun", [...(preload ? ["--preload", preload] : []), api, ...args], {
    cwd: dir,
    encoding: "utf8",
    timeout: 20_000,
    env: {
      ...process.env,
      HOME: dir,
      XDG_CONFIG_HOME: dir,
      WECHAT_APP_ID: "test-app",
      WECHAT_APP_SECRET: "test-secret",
    },
  });
}

test("literal text escapes HTML, preserves Markdown and line breaks, and does not rewrite links", () => {
  assert.equal(
    textToWechatHtml('# 标题\n\n**原文** [链接](https://example.com)\n  <tag>& "\''),
    '<div style="white-space: pre-wrap;"># 标题<br><br>**原文** [链接](https://example.com)<br>  &lt;tag&gt;&amp; &quot;&#39;</div>',
  );
  assert.equal(textToWechatHtml("a\r\nb\rc"), '<div style="white-space: pre-wrap;">a<br>b<br>c</div>');
});

test("image-text limits reject oversized input rather than compressing it", () => {
  validateImageText("题".repeat(20), "文".repeat(1000), 9);
  assert.throws(() => validateImageText("题".repeat(21), "正文", 1), /not auto-truncated/);
  assert.throws(() => validateImageText("标题", "文".repeat(1001), 1), /not auto-truncated/);
  assert.throws(() => validateImageText("标题", "正文", 10), /1-9 images/);
});

test("API dry-run accepts literal content, retains long summaries and creates no rendered files", (t) => {
  const dir = fixture(t);
  const content = "  # 原文\n\n**粗体**\n![图](missing.png)\n[链接](https://example.com)\n<tag>&\t  ";
  const summary = "摘要".repeat(100);
  const result = runApi(dir, ["--title", "单独标题", "--content", content, "--summary", summary, "--dry-run"]);
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.content, content);
  assert.equal(data.htmlContent, textToWechatHtml(content));
  assert.equal(data.digest, summary);
  assert.equal(data.inputType, "text");
  assert.equal(data.imageCount, 0);
  // Bun may create its macOS Library cache under the isolated HOME.
  assert.deepEqual(fs.readdirSync(dir, { recursive: true }).filter((name) => String(name).endsWith(".html")), []);
});

test(".md files are read literally, without frontmatter extraction or image resolution", (t) => {
  const dir = fixture(t);
  const content = "---\ntitle: 不应提取\n---\n# 保留\n![图](missing.png)\n";
  const file = path.join(dir, "input.md");
  fs.writeFileSync(file, content);
  const result = runApi(dir, [file, "--title", "显式标题", "--dry-run"]);
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.title, "显式标题");
  assert.equal(data.content, content);
  assert.deepEqual(fs.readdirSync(dir, { recursive: true }).filter((name) => /\.(md|html)$/.test(String(name))), ["input.md"]);
});

test("text input requires a separate title and rejects removed options or mixed inputs", (t) => {
  const dir = fixture(t);
  for (const args of [
    ["--content", "# 不自动生成标题", "--dry-run"],
    ["--title", "标题", "--content", "正文", "--theme", "grace", "--dry-run"],
    ["input.txt", "--title", "标题", "--content", "正文", "--dry-run"],
  ]) {
    assert.notEqual(runApi(dir, args).status, 0);
  }
  const helpText = runApi(dir, ["--title", "标题", "--content", "--help", "--dry-run"]);
  assert.equal(helpText.status, 0, helpText.stderr);
  assert.equal(JSON.parse(helpText.stdout).content, "--help");
});

test("existing HTML is used without rendering or reading a sibling Markdown file", (t) => {
  const dir = fixture(t);
  fs.writeFileSync(path.join(dir, "input.html"), '<html><head><title>HTML标题</title></head><body><p style="color:red">正文 <a href="https://example.com">链接</a></p></body></html>');
  fs.writeFileSync(path.join(dir, "input.md"), "---\nauthor: 不应读取\n---\n");
  const result = runApi(dir, [path.join(dir, "input.html"), "--dry-run"]);
  assert.equal(result.status, 0, result.stderr);
  const data = JSON.parse(result.stdout);
  assert.equal(data.title, "HTML标题");
  assert.equal(data.author, undefined);
  assert.equal(data.htmlContent, '<p style="color:red">正文 <a href="https://example.com">链接</a></p>');
});

test("removed remote API options are rejected before any upload or draft creation", (t) => {
  const dir = fixture(t);
  for (const option of [
    "--remote", "--remote-host", "--remote-user", "--remote-port",
    "--remote-identity-file", "--remote-known-hosts-file",
    "--remote-strict-host-key-checking", "--remote-connect-timeout", "--remote-proxy-jump",
  ]) {
    const result = runApi(dir, ["--title", "标题", "--content", "原文", "--dry-run", option]);
    assert.notEqual(result.status, 0, option);
    assert.match(result.stderr, /Unknown option/);
  }
});

for (const articleType of ["news", "newspic"]) {
  test(`mocked ${articleType} draft receives the literal body and explicit images without real network calls`, (t) => {
    const dir = fixture(t);
    const image = path.join(dir, "image.png");
    fs.writeFileSync(image, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64"));
    const payloadFile = path.join(dir, "payload.json");
    const preload = path.join(dir, "mock.ts");
    fs.writeFileSync(preload, `
      import fs from "node:fs";
      globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        if (url.hostname !== "api.weixin.qq.com") throw new Error("Unexpected host: " + url.hostname);
        if (url.pathname === "/cgi-bin/token") return Response.json({access_token:"fake-token"});
        if (url.pathname === "/cgi-bin/media/uploadimg") return Response.json({url:"https://mmbiz.qpic.cn/test.png"});
        if (url.pathname === "/cgi-bin/material/add_material") return Response.json({media_id:"fake-image",url:"https://mmbiz.qpic.cn/test.png"});
        if (url.pathname === "/cgi-bin/draft/add") {
          fs.writeFileSync(${JSON.stringify(payloadFile)}, String(init.body));
          return Response.json({media_id:"fake-draft"});
        }
        throw new Error("Unexpected endpoint: " + url.pathname);
      };
    `);
    const content = "  # 原文\n\n\n**不排版** & <tag>\t  \n";
    const result = runApi(dir, ["--type", articleType, "--title", "标题", "--content", content, "--image", image], preload);
    assert.equal(result.status, 0, result.stderr);
    const response = JSON.parse(result.stdout);
    assert.equal(response.media_id, "fake-draft");
    assert.equal(response.method, "api");
    const article = JSON.parse(fs.readFileSync(payloadFile, "utf8")).articles[0];
    assert.equal(article.article_type, articleType);
    assert.equal(article.content, articleType === "news"
      ? textToWechatHtml(content) + '<img src="https://mmbiz.qpic.cn/test.png">'
      : content);
    if (articleType === "news") assert.equal(article.thumb_media_id, "fake-image");
    else assert.deepEqual(article.image_info.image_list, [{ image_media_id: "fake-image" }]);
  });
}
