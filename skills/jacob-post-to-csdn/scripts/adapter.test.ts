import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Browser, Page, Response } from "./agent-browser.js";
import { inspectImages, rewriteImages } from "./images.js";
test("CLI actions keep article text as a literal operand, not a shell or script", async () => {
  const calls: Array<{args:string[]; input?:string}> = [];
  const browser = new Browser(async (args,input) => {
    calls.push({args,input});
    if(args[0]==="eval") return {result:{href:"about:blank",value:undefined}};
    return {url:"about:blank"};
  });
  try {
    await new Page(browser).locator('input[placeholder*="标题"]').fill('--json $(touch /tmp/should-not-exist)');
    const fill=calls.find(c=>c.args[0]==="fill")!;
    assert.deepEqual(fill.args.slice(-2),["--","--json $(touch /tmp/should-not-exist)"]);
    assert.ok(calls.some(c=>c.args[0]==="eval"&&c.args.includes("--stdin")&&c.input));
  } finally {await browser.close();}
});
test("an ambiguous click is never retried by the browser port", async () => {
  let clicks=0;
  const browser=new Browser(async args=>{
    if(args[0]==="eval")return {result:{href:"about:blank",value:undefined}};
    if(args[0]==="click"){clicks++;throw new Error("effect unknown");}
    return {};
  });
  try {await assert.rejects(new Page(browser).locator("button").click(),/effect unknown/);assert.equal(clicks,1);}
  finally {await browser.close();}
});
test("close only ends this browser and removes its private temporary files", async()=>{
  const calls:string[][]=[];const browser=new Browser(async args=>{calls.push(args);return {};});
  const dir=browser.directory;assert.equal(fs.statSync(dir).mode & 0o777,0o700);
  await browser.close();await browser.close();
  assert.deepEqual(calls,[["close"]]);assert.equal(fs.existsSync(dir),false);
  await assert.rejects(browser.command(["open"]),/已关闭/);
});
test("failed cleanup stays retryable without reopening the browser",async()=>{
  let tries=0;const browser=new Browser(async args=>{if(args[0]==="close"&&++tries===1)throw new Error("disconnect");return {};});
  await assert.rejects(browser.close(),/disconnect/);await browser.close();assert.equal(tries,2);
});
test("captured responses expose the same business fields as the old evidence checks",async()=>{
  const response=new Response("r1",{url:"https://bizapi.csdn.net/blog-console-api/v3/mdeditor/saveArticle",status:200,method:"POST",resourceType:"Fetch",responseHeaders:{"Content-Type":"application/json"},responseBody:'{"code":200,"data":{"article_id":123}}'});
  assert.equal(response.request().method(),"POST");assert.equal((await response.json()).code,200);
  await assert.rejects(new Response("r2",{status:200}).json(),/正文不可用/);
});
test("upload URL replacement changes only real image nodes, not identical code examples",()=>{
  const body='```md\n![x](./image.png)\n```\n\n![x](./image.png)\n\n![x](./image.png)';
  const images=inspectImages(body,"/tmp");assert.equal(images.length,2);
  const changed=rewriteImages(body,images.map(image=>({range:image.sourceRange,value:"![x](https://example.com/image.png)"})));
  assert.ok(changed.startsWith('```md\n![x](./image.png)\n```'));
  assert.equal(changed.split('https://example.com/image.png').length-1,2);
});
test("pre-edit baseline includes subsequent autosaves and excludes old/pending requests", async () => {
  const calls: string[][] = [];
  const records: any[] = [
    { requestId: "old", method: "POST", status: 200, url: "https://bizapi.csdn.net/blog-console-api/v3/mdeditor/saveArticle" },
    { requestId: "pending-old", method: "POST", status: 0, url: "https://bizapi.csdn.net/blog-console-api/v3/mdeditor/saveArticle" },
  ];
  const browser = new Browser(async args => {
    calls.push(args);
    if (args[0] === "network" && args[1] === "requests") return { requests: records };
    if (args[0] === "network" && args[1] === "request") return {
      ...records.find(record => record.requestId === args[2]), responseBody: '{"code":200,"data":{"article_id":123}}',
    };
    return {};
  });
  try {
    const page = new Page(browser);
    const baseline = await page.responseBaseline();
    records[1].status = 200;
    records.push({ requestId: "autosave", method: "POST", status: 200, url: "https://bizapi.csdn.net/blog-console-api/v3/mdeditor/saveArticle" },
      { requestId: "analytics", method: "POST", status: 200, url: "https://example.com/events" });
    const responses = await page.responsesSince(baseline, response => response.url().includes("mdeditor/saveArticle"));
    assert.deepEqual(responses.map(response => response.id), ["autosave"]);
    assert.deepEqual(calls.filter(args => args[1] === "request").map(args => args[2]), ["autosave"]);
  } finally { await browser.close(); }
});

test('native CLI output preserves UTF-8 characters split across stdout chunks', async () => {
  const {default: os} = await import('node:os');
  const {default: path} = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jacob-utf8-cli-'));
  const script = path.join(dir, 'fake-cli');
  const previous = process.env.AGENT_BROWSER_BIN;
  // Deliberately split the three-byte Chinese character across two pipe writes.
  fs.writeFileSync(script, `#!${process.execPath}\nconst b=Buffer.from(JSON.stringify({success:true,data:{result:'中文'}}));const i=b.indexOf(Buffer.from('中'))+1;process.stdout.write(b.subarray(0,i));setTimeout(()=>process.stdout.write(b.subarray(i)),30);`, {mode:0o700});
  process.env.AGENT_BROWSER_BIN = script;
  const browser = new Browser();
  try {assert.equal((await browser.command(['eval'])).result, '中文');}
  finally {await browser.close(); if(previous===undefined) delete process.env.AGENT_BROWSER_BIN; else process.env.AGENT_BROWSER_BIN=previous; fs.rmSync(dir,{recursive:true,force:true});}
});

test("URL queries and action follow-up queries share the requested timeout", async () => {
  const calls: Array<{args: string[]; timeout: number}> = [];
  const browser = new Browser(async (args, _, timeout) => {
    calls.push({args, timeout});
    await new Promise(resolve => setTimeout(resolve, 10));
    return {url: "about:blank"};
  });
  try {
    const page = new Page(browser); page.setDefaultTimeout(500);
    await page.refreshUrl();
    assert.ok(calls[0].timeout > 0 && calls[0].timeout <= 500);
    await page.act(["click", "--", "button"], 200);
    assert.ok(calls[1].timeout <= 200);
    assert.ok(calls[2].timeout < calls[1].timeout, "URL query consumes the remaining action budget");
  } finally { await browser.close(); }
});

test("navigation and response detail queries do not reset their timeout budgets", async () => {
  const calls: Array<{args: string[]; timeout: number}> = [];
  const browser = new Browser(async (args, _, timeout) => {
    calls.push({args, timeout});
    await new Promise(resolve => setTimeout(resolve, 10));
    if (args[0] === "network" && args[1] === "requests") return {requests: [
      {requestId: "one", method: "POST", status: 200}, {requestId: "two", method: "POST", status: 200}]};
    if (args[0] === "network") return {responseBody: "{}"};
    return {url: "about:blank"};
  });
  try {
    const page = new Page(browser);
    await page.goto("https://example.test/", {timeout: 500, waitUntil: "domcontentloaded"});
    const navigation = calls.splice(0);
    assert.equal(navigation.length, 4);
    for (let i = 1; i < navigation.length; i++) assert.ok(navigation[i].timeout < navigation[i-1].timeout);
    await page.responsesSince(new Set(), () => true, 500);
    assert.equal(calls.length, 3);
    assert.ok(calls[2].timeout < calls[1].timeout && calls[1].timeout < calls[0].timeout);
  } finally { await browser.close(); }
});

test("a write whose budget expires in the command queue is never executed", async () => {
  let release!: () => void;
  const commands: string[] = [];
  const browser = new Browser(async args => {
    commands.push(args[0]);
    if (args[0] === "blocked") await new Promise<void>(resolve => { release = resolve; });
    return {};
  });
  try {
    const first = browser.command(["blocked"]);
    await new Promise(resolve => setTimeout(resolve, 0));
    const second = browser.command(["click"], undefined, 5).then(() => undefined, error => error);
    const error = await Promise.race([second, new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("queued timeout did not settle promptly")), 200))]);
    assert.match(error.message, /命令超时|预算已耗尽/);
    release(); await first;
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(commands, ["blocked"]);
  } finally { release?.(); await browser.close(); }
});

test("an exhausted page deadline prevents further CLI calls", async () => {
  let calls = 0;
  const browser = new Browser(async () => { calls++; return {}; });
  try {
    const page = new Page(browser); page.setDeadline(Date.now() - 1);
    await assert.rejects(page.refreshUrl(), /预算已耗尽/);
    await assert.rejects(page.evaluate(() => true), /预算已耗尽/);
    assert.equal(calls, 0);
  } finally { await browser.close(); }
});

test("a hung native CLI is terminated within its command budget, without a five-second extension", async () => {
  const {default: os} = await import("node:os");
  const {default: path} = await import("node:path");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "csdn-cli-timeout-"));
  const file = path.join(directory, "fake-cli"), previous = process.env.AGENT_BROWSER_BIN;
  fs.writeFileSync(file, `#!${process.execPath}
if(process.argv.includes("close"))console.log(JSON.stringify({success:true,data:{}}));
else setInterval(()=>{},1000);`, {mode:0o700});
  process.env.AGENT_BROWSER_BIN = file;
  const browser = new Browser();
  try {
    const started = Date.now();
    await assert.rejects(browser.command(["eval"], undefined, 100), /命令超时/);
    assert.ok(Date.now() - started < 2000, "no extra five-second timeout grace");
  } finally {
    await browser.close();
    if (previous === undefined) delete process.env.AGENT_BROWSER_BIN; else process.env.AGENT_BROWSER_BIN = previous;
    fs.rmSync(directory, {recursive:true, force:true});
  }
});
