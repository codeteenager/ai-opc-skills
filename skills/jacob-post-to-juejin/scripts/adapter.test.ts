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
    await new Page(browser).locator("input").type("--json", { delay: 10 });
    const type = calls.find(c => c.args[0] === "type")!;
    assert.ok(type.args[1].startsWith("[data-jacob-ab-target="));
    assert.deepEqual(type.args.slice(2), ["--delay", "10", "--", "--json"]);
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
  const response=new Response("r1",{url:"https://api.juejin.cn/content_api/v1/article_draft/update",status:200,method:"POST",resourceType:"Fetch",responseHeaders:{"Content-Type":"application/json"},responseBody:'{"err_no":0}'});
  assert.equal(response.request().resourceType(),"fetch");assert.equal(response.headers()["content-type"],"application/json");assert.equal((await response.json()).err_no,0);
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
    { requestId: "old", method: "POST", status: 200, url: "https://api.juejin.cn/content_api/v1/article_draft/update" },
    { requestId: "pending-old", method: "POST", status: 0, url: "https://api.juejin.cn/content_api/v1/article_draft/update" },
  ];
  const browser = new Browser(async args => {
    calls.push(args);
    if (args[0] === "network" && args[1] === "requests") return { requests: records };
    if (args[0] === "network" && args[1] === "request") return {
      ...records.find(record => record.requestId === args[2]), responseBody: '{"err_no":0}',
    };
    return {};
  });
  try {
    const page = new Page(browser);
    const baseline = await page.responseBaseline();
    records[1].status = 200;
    records.push({ requestId: "autosave", method: "POST", status: 200, url: "https://api.juejin.cn/content_api/v1/article_draft/update" },
      { requestId: "analytics", method: "POST", status: 200, url: "https://example.com/events" });
    const responses = await page.responsesSince(baseline, response => response.url().includes("article_draft/update"));
    assert.deepEqual(responses.map(response => response.id), ["autosave"]);
    assert.deepEqual(calls.filter(args => args[1] === "request").map(args => args[2]), ["autosave"]);
  } finally { await browser.close(); }
});
