import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBrowser, Response } from './agent-browser.js';
import { fillTitle, fillBody, uploadImagesInMarkdown } from './csdn-publisher.js';
import { readEditorContent, waitForEditor, clickSaveDraft } from './draft.js';

// Opt-in real native headless CLI test, localhost only. No account or platform writes.
test('native CSDN editor: hidden title activation, exact replacement, fresh read and long body', {timeout: 120000}, async () => {
  let persisted = {title: '', body: ''}, saves = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/save') {
      req.setEncoding('utf8'); let data = ''; req.on('data', c => {data += c;}); req.on('end', () => {
        persisted = JSON.parse(data); saves++;
        res.writeHead(200, {'Content-Type': 'application/json'}); res.end('{"code":200,"data":{"article_id":123}}');
      });
    } else {
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'});
      res.end(`<!doctype html><meta charset="utf-8">
        <div class="article-bar__title-display">${persisted.title || '未命名文章'}</div>
        <input class="article-bar__title" placeholder="文章标题" style="display:none">
        <pre class="editor__inner" contenteditable="true" style="width:700px;min-height:150px"></pre>
        <div class="article-bar__publish"><button>发布文章</button></div>
        <div role="dialog" style="display:none"><button id="draft">
          保存为草稿 </button><button id="publish">正式发布</button></div>
        <script>
          const input = document.querySelector('input'), display = document.querySelector('.article-bar__title-display'), body = document.querySelector('pre');
          input.value = ${JSON.stringify(persisted.title).replace(/</g, '\\u003c')};
          let model = ${JSON.stringify(persisted.body).replace(/</g, '\\u003c')} || '\\n';
          const render = () => {
            const section = document.createElement('div'); section.className = 'cledit-section';
            const lines = model.split('\\n');
            lines.forEach((line, i) => {
              section.appendChild(document.createTextNode(line));
              if (i < lines.length - 1) {
                const lf = document.createElement('span'); lf.className = 'lf';
                const hidden = document.createElement('span'); hidden.className = 'hd-lf'; hidden.style.display = 'none'; hidden.textContent = '\\n';
                lf.append(document.createElement('br'), hidden); section.append(lf);
              }
            });
            body.replaceChildren(section, document.createElement('div'));
          }; render();
          display.onclick = () => {display.style.display = 'none'; input.style.display = 'block'; input.focus();};
          input.onblur = () => {display.textContent = input.value; display.style.display = 'block'; input.style.display = 'none';};
          const current = {id:'fixture/content', text:model};
          const save = () => fetch('/save', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({title:input.value, body:model})});
          document.body.__vue__ = {$store: {
            getters: {'content/current': current, 'content/isCurrentEditable': true},
            dispatch: async (action, value) => {
              if (action !== 'content/patchCurrent') throw new Error('Unexpected action');
              model = value.text; current.text = model; render(); await save();
            }
          }};
          let renderTimer;
          input.addEventListener('input', save); body.addEventListener('input', () => {
            clearTimeout(renderTimer); renderTimer = setTimeout(() => {
              model = body.innerText; if (!model.endsWith('\\n')) model += '\\n'; current.text = model; render(); void save();
            }, 100);
          });
          document.querySelector('.article-bar__publish button').onclick = () => document.querySelector('[role=dialog]').style.display = 'block';
          document.getElementById('draft').onclick = () => {void save(); document.querySelector('[role=dialog]').style.display = 'none';};
          document.getElementById('publish').onclick = () => {throw new Error('must never publish');};
        </script>`);
    }
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as {port:number}).port}/`;
  let original: Awaited<ReturnType<typeof createBrowser>> | undefined, reader: typeof original;
  try {
    original = await createBrowser(undefined, true);
    const page = await original.context.newPage(); await page.goto(url);
    await waitForEditor(page, 5000); const baseline = await page.responseBaseline();
    assert.equal(await fillBody(page, ''), '\n');
    await fillTitle(page, '--json 中文'); await fillBody(page, 'Final body\n\n![x](https://example.com/x.png)');
    assert.equal(await clickSaveDraft(page), true);
    await page.waitForResponse(async r => (await r.json()).code === 200, {baseline, timeout:5000, filter:r => r.url().endsWith('/save')});
    reader = await createBrowser(await original.context.storageState(), true);
    const readPage = await reader.context.newPage(); await readPage.goto(url); await waitForEditor(readPage, 5000);
    assert.deepEqual(await readEditorContent(readPage), {title:'--json 中文', body:'Final body\n\n![x](https://example.com/x.png)\n'});
    await page.evaluate(() => {
      const body = document.body as HTMLElement & {__vue__?: unknown; _savedVue?: unknown}; body._savedVue=body.__vue__; delete body.__vue__;
      document.querySelector('pre')!.innerHTML = '<div class="cledit-section">line1<span class="lf"><br><span class="hd-lf" style="display:none">\n</span></span></div><div class="cledit-section">line2</div><div></div>';
    });
    assert.equal((await readEditorContent(page))?.body, 'line1\nline2', 'highlight LF counted once; layout section breaks are not Markdown');
    await page.evaluate(() => {const body=document.body as HTMLElement & {__vue__?: unknown; _savedVue?: unknown}; body.__vue__=body._savedVue; delete body._savedVue;});
    const long = '--json 中文正文'.repeat(6000);
    await fillBody(page, long); assert.equal((await readEditorContent(page))?.body, `${long}\n`);
    // Exercise real browser File/DataTransfer construction on localhost, not platform uploads.
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'csdn-native-mime-'));
    const waitForResponse = page.waitForResponse;
    try {
      await page.evaluate(() => {
        document.querySelector('pre')!.addEventListener('drop', event => {
          const file = (event as DragEvent).dataTransfer!.files[0];
          (document.body as HTMLElement & {lastDrop?: {name:string; type:string}}).lastDrop = {name:file.name, type:file.type};
        });
      });
      page.waitForResponse = async () => new Response('local-fixture', {method:'POST', status:200,
        url:'https://bizapi.csdn.net/image/upload',
        responseBody:'{"code":200,"data":{"url":"https://i-blog.csdnimg.cn/direct/fixture.png"}}'});
      for (const [extension, type] of [['svg','image/svg+xml'], ['avif','image/avif'], ['bmp','image/bmp']]) {
        const name = `image.${extension}`; fs.writeFileSync(path.join(directory, name), 'fixture');
        const result = await uploadImagesInMarkdown(page, `![x](./${name})`, directory, 5000);
        assert.deepEqual(result.warnings, []);
        assert.deepEqual(await page.evaluate(() => (document.body as HTMLElement & {lastDrop?: unknown}).lastDrop), {name, type});
      }
    } finally { page.waitForResponse = waitForResponse; fs.rmSync(directory, {recursive:true, force:true}); }
    assert.ok(saves >= 2);
  } finally {
    await Promise.allSettled([reader?.browser.close(), original?.browser.close()]); server.closeAllConnections();
    await new Promise<void>(r => server.close(() => r()));
  }
});
