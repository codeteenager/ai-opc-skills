import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchChrome, tryConnectExisting, findExistingChromeDebugPort, getPageSession, waitForNewTab, clickElement, typeText, evaluate, sleep, getAccountProfileDir, type ChromeSession, type CdpConnection } from './cdp.ts';
import { loadWechatExtendConfig, resolveAccount } from './wechat-extend-config.ts';

const WECHAT_URL = 'https://mp.weixin.qq.com/';
const BODY_EDITOR_SELECTOR = '.rich_media_content .ProseMirror';
const COVER_AREA_SELECTOR = '.setting-group__cover_area';
const COVER_BOX_SELECTOR = '.setting-group__cover_area .select-cover__btn';
const COVER_MENU_SELECTOR = '.pop-opr__group.js_cover_opr';
const IMG_PICKER_DIALOG_SELECTOR = '.weui-desktop-dialog_img-picker';
const COVER_EDIT_DIALOG_SELECTOR = '.cover-edit-dialog';
const COVER_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.bmp']);
const DOM_VISIBILITY_HELPER = `
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  };
`;
const COVER_IMAGE_HELPER = `
  const imageUrls = (root) => {
    const urls = new Set();
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (el.tagName === 'IMG' && el.src) urls.add(el.src);
      const bg = getComputedStyle(el).backgroundImage || '';
      for (const match of bg.matchAll(/url\\(["']?([^"')]+)["']?\\)/g)) urls.add(match[1]);
    }
    return Array.from(urls);
  };
`;
const COVER_UPLOAD_TRACKER = '__jacobWechatCoverUpload';

interface PageTarget {
  targetId: string;
  url: string;
  type: string;
}

export function selectWechatTab(targets: PageTarget[]): PageTarget | undefined {
  const pages: Array<{ target: PageTarget; url: URL }> = [];
  for (const target of targets) {
    if (target.type !== 'page') continue;
    try {
      const url = new URL(target.url);
      if (url.protocol === 'https:' && url.hostname === 'mp.weixin.qq.com') pages.push({ target, url });
    } catch {
      // Ignore targets without a valid page URL.
    }
  }
  return (pages.find(({ url }) => url.pathname === '/cgi-bin/home' && !!url.searchParams.get('token'))
    || pages.find(({ url }) => !!url.searchParams.get('token'))
    || pages.find(({ url }) => url.pathname === '/cgi-bin/home') || pages[0])?.target;
}

export function coverAssetKey(value: string): string {
  try {
    const url = new URL(value);
    // WeChat serves the same asset at different sizes and with crop/query parameters.
    const match = url.pathname.match(/^\/(mmbiz_[^/]+\/[^/]+)\/\d+\/?$/);
    if (url.hostname === 'mmbiz.qpic.cn' && match) return `${url.origin}/${match[1]}`;
    return url.href;
  } catch {
    return value;
  }
}

interface ImageInfo {
  placeholder: string;
  localPath: string;
  originalPath: string;
}

interface ArticleOptions {
  title: string;
  content?: string;
  htmlFile?: string;
  author?: string;
  summary?: string;
  images?: string[];
  contentImages?: ImageInfo[];
  cover?: string;
  submit?: boolean;
  profileDir?: string;
  cdpPort?: number;
}

async function sendQrToTelegram(session: ChromeSession): Promise<void> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) return;

  // Wait for QR to render before extracting
  await sleep(2000);

  try {
    // Try to extract QR image from DOM first (avoids full-page screenshot noise)
    const domResult = await session.cdp.send<{ result: { value: string } }>('Runtime.evaluate', {
      expression: `
        (function() {
          const selectors = [
            '.login__type__container__scan img',
            '.login_img img',
            '#login_container img',
            '.qrcode img',
            'img[src*="qrcode"]',
            'img[src*="login"]',
          ];
          for (const sel of selectors) {
            const el = document.querySelector(sel);
            if (el?.src && !el.src.startsWith('data:,')) return el.src.startsWith('data:') ? el.src : 'url:' + el.src;
          }
          const canvas = document.querySelector('canvas');
          if (canvas) try { return canvas.toDataURL('image/png'); } catch {}
          return '';
        })()
      `,
      returnByValue: true,
    }, { sessionId: session.sessionId });

    const raw = (domResult.result.value as string) ?? '';
    let imgBuffer: Buffer;

    if (raw.startsWith('data:image')) {
      imgBuffer = Buffer.from(raw.split(',')[1] ?? '', 'base64');
    } else if (raw.startsWith('url:')) {
      // Fetch inside Chrome to carry WeChat session cookies
      const imgUrl = raw.slice(4);
      const inBrowserFetch = await session.cdp.send<{ result: { value: string } }>('Runtime.evaluate', {
        expression: `
          (async () => {
            const resp = await fetch(${JSON.stringify(imgUrl)}, { credentials: 'include' });
            const buf = await resp.arrayBuffer();
            const bytes = new Uint8Array(buf);
            let b = '';
            for (let i = 0; i < bytes.length; i++) b += String.fromCharCode(bytes[i]);
            return btoa(b);
          })()
        `,
        returnByValue: true,
        awaitPromise: true,
      }, { sessionId: session.sessionId });
      imgBuffer = Buffer.from((inBrowserFetch.result.value as string) ?? '', 'base64');
    } else {
      // Fallback: viewport screenshot (smaller than full-page; QR is usually in viewport)
      const screenshotResp = await session.cdp.send<{ data: string }>(
        'Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, { sessionId: session.sessionId }
      );
      imgBuffer = Buffer.from(screenshotResp.data ?? '', 'base64');
    }

    const boundary = `tgboundary${Date.now()}`;
    const parts: Buffer[] = [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n${chatId}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="caption"\r\n\r\nWeChat QR code — please scan to log in\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="photo"; filename="qr.png"\r\nContent-Type: image/png\r\n\r\n`),
      imgBuffer,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ];
    const tgResp = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      body: Buffer.concat(parts),
      signal: AbortSignal.timeout(10_000),
    });
    const tgJson = await tgResp.json() as { ok: boolean; description?: string };
    if (tgJson.ok) {
      console.log('[wechat] QR code sent to Telegram.');
    } else {
      console.error('[wechat] Telegram send failed:', tgJson.description);
    }
  } catch (err) {
    console.error('[wechat] Failed to send QR to Telegram:', err);
  }
}

async function waitForLogin(session: ChromeSession, timeoutMs = 120_000): Promise<boolean> {
  // Notify via Telegram if configured (no-op when env vars absent)
  await sendQrToTelegram(session);
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const url = await evaluate<string>(session, 'window.location.href');
    if (url.includes('/cgi-bin/home')) return true;
    await sleep(2000);
  }
  return false;
}

async function waitForElement(session: ChromeSession, selector: string, timeoutMs = 10_000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await evaluate<boolean>(session, `!!document.querySelector('${selector}')`);
    if (found) return true;
    await sleep(500);
  }
  return false;
}

async function waitForVisible(session: ChromeSession, selector: string, timeoutMs = 10_000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const visible = await evaluate<boolean>(session, `(function(){
      ${DOM_VISIBILITY_HELPER}
      return Array.from(document.querySelectorAll(${JSON.stringify(selector)})).some(vis);
    })()`);
    if (visible) return true;
    await sleep(400);
  }
  return false;
}

async function clickMenuByText(session: ChromeSession, text: string, maxRetries = 5): Promise<void> {
  console.log(`[wechat] Clicking "${text}" menu...`);
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    const posResult = await session.cdp.send<{ result: { value: string } }>('Runtime.evaluate', {
      expression: `
        (function() {
          const items = document.querySelectorAll('.new-creation__menu .new-creation__menu-item');
          for (const item of items) {
            const title = item.querySelector('.new-creation__menu-title');
            if (title && title.textContent?.trim() === '${text}') {
              item.scrollIntoView({ block: 'center' });
              const rect = item.getBoundingClientRect();
              return JSON.stringify({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
            }
          }
          return 'null';
        })()
      `,
      returnByValue: true,
    }, { sessionId: session.sessionId });

    if (posResult.result.value !== 'null') {
      const pos = JSON.parse(posResult.result.value);
      await session.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, { sessionId: session.sessionId });
      await sleep(100);
      await session.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 }, { sessionId: session.sessionId });
      return;
    }

    if (attempt < maxRetries) {
      const delay = Math.min(1000 * attempt, 3000);
      console.log(`[wechat] Menu "${text}" not found, retrying in ${delay}ms (${attempt}/${maxRetries})...`);
      await sleep(delay);
    }
  }
  throw new Error(`Menu "${text}" not found after ${maxRetries} attempts`);
}

async function copyImageToClipboard(imagePath: string): Promise<void> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const copyScript = path.join(__dirname, './copy-to-clipboard.ts');
  const runtime = process.versions.bun ? process.execPath : 'bun';
  const result = spawnSync(runtime, [copyScript, 'image', imagePath], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`Failed to copy image: ${imagePath}`);
}

async function sendCopy(cdp: CdpConnection, sessionId: string): Promise<void> {
  const modifiers = process.platform === 'darwin' ? 4 : 2;
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'c', code: 'KeyC', modifiers, windowsVirtualKeyCode: 67, commands: ['copy'] }, { sessionId });
  await sleep(50);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'c', code: 'KeyC', modifiers, windowsVirtualKeyCode: 67 }, { sessionId });
}

async function sendPaste(cdp?: CdpConnection, sessionId?: string): Promise<void> {
  if (!cdp || !sessionId) {
    throw new Error('Targeted paste requires a Chrome DevTools session');
  }

  const modifiers = process.platform === 'darwin' ? 4 : 2;
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'v', code: 'KeyV', modifiers, windowsVirtualKeyCode: 86, commands: ['paste'] }, { sessionId });
  await sleep(50);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'v', code: 'KeyV', modifiers, windowsVirtualKeyCode: 86 }, { sessionId });
}

export async function copyHtmlFromBrowser(cdp: CdpConnection, htmlFilePath: string, contentImages: ImageInfo[] = []): Promise<void> {
  const absolutePath = path.isAbsolute(htmlFilePath) ? htmlFilePath : path.resolve(process.cwd(), htmlFilePath);
  const fileUrl = pathToFileURL(absolutePath).href;

  console.log(`[wechat] Opening HTML file in new tab: ${fileUrl}`);

  const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: fileUrl });
  try {
    const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });

    await cdp.send('Page.enable', {}, { sessionId });
    await cdp.send('Runtime.enable', {}, { sessionId });
    await sleep(2000);

    if (contentImages.length > 0) {
      console.log('[wechat] Replacing img tags with placeholders for browser paste...');
      const replacements = contentImages.map(img => ({ placeholder: img.placeholder, localPath: img.localPath }));
      await cdp.send<{ result: { value: unknown } }>('Runtime.evaluate', {
        expression: `
          (function() {
            const replacements = ${JSON.stringify(replacements)};
            for (const r of replacements) {
              const imgs = Array.from(document.querySelectorAll('img')).filter(img =>
                img.getAttribute('src') === r.placeholder || img.getAttribute('data-local-path') === r.localPath);
              for (const img of imgs) {
                const text = document.createTextNode(r.placeholder);
                img.parentNode.replaceChild(text, img);
              }
            }
            return true;
          })()
        `,
        returnByValue: true,
      }, { sessionId });
      await sleep(500);
    }

    console.log('[wechat] Selecting #output content...');
    await cdp.send<{ result: { value: unknown } }>('Runtime.evaluate', {
      expression: `
        (function() {
          const output = document.querySelector('#output') || document.body;
          const range = document.createRange();
          range.selectNodeContents(output);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          return true;
        })()
      `,
      returnByValue: true,
    }, { sessionId });
    await sleep(300);

    console.log('[wechat] Activating HTML tab for copy...');
    await cdp.send('Target.activateTarget', { targetId });
    await sleep(300);

    console.log('[wechat] Copying content...');
    await sendCopy(cdp, sessionId);
    await sleep(1000);

  } finally {
    await cdp.send('Target.closeTarget', { targetId });
  }
}

export async function pasteFromClipboardInEditor(session: ChromeSession): Promise<void> {
  console.log('[wechat] Activating editor tab for paste...');
  if (session.targetId) {
    await session.cdp.send('Target.activateTarget', { targetId: session.targetId });
    await sleep(300);
  }
  await prepareEditorPasteTarget(session, 'clipboard paste');
  console.log('[wechat] Pasting content...');
  await sendPaste(session.cdp, session.sessionId);
  await sleep(1000);
}

interface CoverState {
  images: string[];
  uploadedImages: string[];
  pickerOpen: boolean;
  cropOpen: boolean;
  cropKey: string;
  error: string;
}

async function getCoverState(session: ChromeSession): Promise<CoverState> {
  return evaluate(session, `(function(){
    ${DOM_VISIBILITY_HELPER}
    ${COVER_IMAGE_HELPER}
    const area = document.querySelector('${COVER_AREA_SELECTOR}');
    const crop = Array.from(document.querySelectorAll('${COVER_EDIT_DIALOG_SELECTOR}')).find(vis);
    const tracker = window.${COVER_UPLOAD_TRACKER};
    if (crop && tracker && !tracker.dialogIds.has(crop)) tracker.dialogIds.set(crop, ++tracker.nextDialogId);
    return {
      images: area ? imageUrls(area) : [],
      uploadedImages: tracker ? Array.from(tracker.images) : [],
      pickerOpen: Array.from(document.querySelectorAll('${IMG_PICKER_DIALOG_SELECTOR}')).some(vis),
      cropOpen: !!crop,
      cropKey: crop ? JSON.stringify([tracker?.dialogIds.get(crop), crop.innerText, imageUrls(crop)]) : '',
      error: Array.from(document.querySelectorAll('.weui-desktop-toast')).filter(vis)
        .map(el => (el.innerText || '').trim()).filter(text => /上传失败|失败/.test(text)).join(' | '),
    };
  })()`);
}

async function clickDialogButton(session: ChromeSession, selector: string, text: string): Promise<boolean> {
  return evaluate(session, `(function(){
    ${DOM_VISIBILITY_HELPER}
    const dialog = Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(vis);
    if (!dialog) return false;
    const button = Array.from(dialog.querySelectorAll('button')).find(el =>
      (el.textContent || '').trim() === ${JSON.stringify(text)} && vis(el) && !el.disabled
      && el.getAttribute('aria-disabled') !== 'true' && !String(el.className || '').includes('disabled'));
    if (!button) return false;
    button.click();
    return true;
  })()`);
}

async function trackCoverUpload(session: ChromeSession): Promise<void> {
  const ready = await evaluate<boolean>(session, `(function(){
    ${DOM_VISIBILITY_HELPER}
    window.${COVER_UPLOAD_TRACKER}?.observer.disconnect();
    const picker = Array.from(document.querySelectorAll('${IMG_PICKER_DIALOG_SELECTOR}')).find(vis);
    if (!picker) return false;
    const tracker = { images: new Set(), dialogIds: new WeakMap(), nextDialogId: 0 };
    tracker.observer = new MutationObserver(records => {
      for (const record of records) {
        const nodes = record.type === 'attributes' ? [record.target] : Array.from(record.addedNodes);
        for (const node of nodes) {
          if (node.nodeType !== 1) continue;
          const images = record.type === 'attributes' ? [node] : [node, ...node.querySelectorAll('img')];
          for (const image of images) {
            // Local data/blob previews are not uploaded asset evidence.
            if (image.tagName === 'IMG' && /^https?:/.test(image.src || '')) tracker.images.add(image.src);
          }
        }
      }
    });
    tracker.observer.observe(picker, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
    window.${COVER_UPLOAD_TRACKER} = tracker;
    return true;
  })()`);
  if (!ready) throw new Error('Image library dialog disappeared before upload');
}

export async function setCoverFromFile(session: ChromeSession, coverFile: string): Promise<void> {
  const coverAbsolutePath = path.resolve(coverFile);
  console.log(`[wechat] Setting cover from file: ${path.basename(coverAbsolutePath)}`);

  const boxPos = await evaluate<{ x: number; y: number } | null>(session, `(function(){
    const el = document.querySelector('${COVER_BOX_SELECTOR}');
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return r.width >= 4 && r.height >= 4 ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
  })()`);
  if (!boxPos) throw new Error('Cover area not found in editor');
  await session.cdp.send('Target.activateTarget', { targetId: session.targetId });
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await session.cdp.send('Input.dispatchMouseEvent', {
      type, ...boxPos, ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }),
    }, { sessionId: session.sessionId });
  }
  if (!await waitForVisible(session, COVER_MENU_SELECTOR)) throw new Error('Cover menu did not open');
  const clickedLibrary = await evaluate<boolean>(session, `(function(){
    ${DOM_VISIBILITY_HELPER}
    for (const menu of Array.from(document.querySelectorAll('${COVER_MENU_SELECTOR}')).filter(vis)) {
      const item = menu.querySelector('a.js_imagedialog');
      if (item && vis(item)) { item.click(); return true; }
    }
    return false;
  })()`);
  if (!clickedLibrary) throw new Error('Cover menu item "从图片库选择" not found');
  if (!await waitForVisible(session, IMG_PICKER_DIALOG_SELECTOR)) throw new Error('Image library dialog did not open');

  try {
    await trackCoverUpload(session);
    const { result } = await session.cdp.send<{ result: { objectId?: string } }>('Runtime.evaluate', {
      expression: `(function(){
        ${DOM_VISIBILITY_HELPER}
        const picker = Array.from(document.querySelectorAll('${IMG_PICKER_DIALOG_SELECTOR}')).find(vis);
        return picker?.querySelector('input[type=file]') || null;
      })()`,
    }, { sessionId: session.sessionId });
    if (!result.objectId) throw new Error('File input not found in image library dialog');
    await session.cdp.send('DOM.setFileInputFiles', {
      files: [coverAbsolutePath], objectId: result.objectId,
    }, { sessionId: session.sessionId });

    const uploadStart = Date.now();
    let uploadedAssets: Set<string> | undefined;
    while (Date.now() - uploadStart < 25_000) {
      const state = await getCoverState(session);
      if (state.error) throw new Error(`Cover upload failed: ${state.error}`);
      const observedAssets = new Set(state.uploadedImages.map(coverAssetKey));
      if (observedAssets.size > 1) throw new Error('Cover upload is ambiguous: multiple image assets appeared');
      if (state.uploadedImages.length && await clickDialogButton(session, IMG_PICKER_DIALOG_SELECTOR, '下一步')) {
        uploadedAssets = observedAssets;
        break;
      }
      await sleep(400);
    }
    if (!uploadedAssets) throw new Error('Cover upload did not complete: no upload image evidence or 下一步 unavailable');

    const applyStart = Date.now();
    const confirmedCrops = new Set<string>();
    while (Date.now() - applyStart < 30_000) {
      const state = await getCoverState(session);
      if (state.error) throw new Error(`Cover upload failed: ${state.error}`);
      if (!state.pickerOpen && !state.cropOpen && state.images.some(image => uploadedAssets.has(coverAssetKey(image)))) {
        console.log('[wechat] Cover set OK.');
        return;
      }
      if (state.cropOpen && !confirmedCrops.has(state.cropKey)) {
        if (confirmedCrops.size >= 3) throw new Error('Cover crop exceeded three confirmation steps');
        if (await clickDialogButton(session, COVER_EDIT_DIALOG_SELECTOR, '确认')) {
          confirmedCrops.add(state.cropKey);
          console.log(`[wechat] Cover crop confirmed (round ${confirmedCrops.size}).`);
        }
      }
      await sleep(400);
    }
    throw new Error('Cover upload did not take effect: thumbnail does not match uploaded asset or image/crop dialog still open');
  } finally {
    await evaluate(session, `(function(){
      window.${COVER_UPLOAD_TRACKER}?.observer.disconnect();
      delete window.${COVER_UPLOAD_TRACKER};
    })()`).catch(() => console.warn('[wechat] Could not clean up cover upload observer.'));
  }
}

async function verifyTitleUnchangedBeforeSave(session: ChromeSession, expectedTitle: string): Promise<void> {
  if (!expectedTitle) return;

  const actualTitle = await evaluate<string>(session, `document.querySelector('#title')?.value || ''`);
  if (actualTitle !== expectedTitle) {
    throw new Error(`Title was modified during paste. Expected: "${expectedTitle}", got: "${actualTitle}"`);
  }
}

async function prepareEditorPasteTarget(
  session: ChromeSession,
  context: string,
  options: { clickEditor?: boolean } = {},
): Promise<void> {
  await session.cdp.send('Target.activateTarget', { targetId: session.targetId }).catch(() => {});
  await sleep(100);

  if (options.clickEditor) {
    await clickElement(session, BODY_EDITOR_SELECTOR);
    await sleep(200);
  }

  const ready = await evaluate<boolean>(session, `
    (function() {
      const editor = document.querySelector(${JSON.stringify(BODY_EDITOR_SELECTOR)});
      if (!editor) return false;

      const active = document.activeElement;
      const selection = window.getSelection();
      const selectionInEditor = !!selection && selection.rangeCount > 0 && !!selection.anchorNode && editor.contains(selection.anchorNode);
      const focusInEditor = !!active && (active === editor || editor.contains(active));
      const activeIsUnsafeInput = !!active && (
        active.matches?.('#title, #author, #js_description') ||
        ((active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') && !editor.contains(active))
      );
      if (activeIsUnsafeInput) return false;
      if (selectionInEditor || focusInEditor) return true;

      if (${JSON.stringify(Boolean(options.clickEditor))}) {
        editor.focus();
        const nextActive = document.activeElement;
        return nextActive === editor || editor.contains(nextActive);
      }

      return false;
    })()
  `);

  if (ready) return;

  const activeElement = await evaluate<string>(session, `
    (function() {
      const el = document.activeElement;
      if (!el) return '(none)';
      const id = el.id ? '#' + el.id : '';
      const className = typeof el.className === 'string' && el.className ? '.' + el.className.split(/\\s+/).join('.') : '';
      return el.tagName.toLowerCase() + id + className;
    })()
  `);
  throw new Error(`Body editor is not focused before ${context}; active element: ${activeElement}`);
}

function parseHtmlMeta(htmlPath: string): { title: string; author: string; summary: string; contentImages: ImageInfo[] } {
  const content = fs.readFileSync(htmlPath, 'utf-8');

  let title = '';
  const titleMatch = content.match(/<title>([^<]+)<\/title>/i);
  if (titleMatch) title = titleMatch[1]!;

  let author = '';
  const authorMatch = content.match(/<meta\s+name=["']author["']\s+content=["']([^"']+)["']/i)
    || content.match(/<meta\s+content=["']([^"']+)["']\s+name=["']author["']/i);
  if (authorMatch) author = authorMatch[1]!;

  let summary = '';
  const descMatch = content.match(/<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i)
    || content.match(/<meta\s+content=["']([^"']+)["']\s+name=["']description["']/i);
  if (descMatch) summary = descMatch[1]!;

  if (!summary) {
    const firstPMatch = content.match(/<p[^>]*>([^<]+)<\/p>/i);
    if (firstPMatch) {
      const text = firstPMatch[1]!.replace(/<[^>]+>/g, '').trim();
      if (text.length > 20) {
        summary = text.length > 120 ? text.slice(0, 117) + '...' : text;
      }
    }
  }

  const contentImages: ImageInfo[] = [];
  const imgRegex = /<img[^>]*\ssrc=["']([^"']+)["'][^>]*>/gi;
  const matches = [...content.matchAll(imgRegex)];
  for (const match of matches) {
    const [fullTag, src] = match;
    if (!src || src.startsWith('http')) continue;
    const localPathMatch = fullTag.match(/data-local-path=["']([^"']+)["']/);
    if (localPathMatch) {
      contentImages.push({
        placeholder: src,
        localPath: localPathMatch[1]!,
        originalPath: src,
      });
    }
  }

  return { title, author, summary, contentImages };
}

async function selectAndReplacePlaceholder(session: ChromeSession, placeholder: string): Promise<boolean> {
  const result = await session.cdp.send<{ result: { value: boolean } }>('Runtime.evaluate', {
    expression: `
      (function() {
        const editor = document.querySelector(${JSON.stringify(BODY_EDITOR_SELECTOR)});
        if (!editor) return false;

        const placeholder = ${JSON.stringify(placeholder)};
        const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, null, false);
        let node;

        while ((node = walker.nextNode())) {
          const text = node.textContent || '';
          let searchStart = 0;
          let idx;
          // Search for exact match (not prefix of longer placeholder like XIMGPH_1 in XIMGPH_10)
          while ((idx = text.indexOf(placeholder, searchStart)) !== -1) {
            const afterIdx = idx + placeholder.length;
            const charAfter = text[afterIdx];
            // Exact match if next char is not a digit
            if (charAfter === undefined || !/\\d/.test(charAfter)) {
              node.parentElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
              editor.focus();

              const range = document.createRange();
              range.setStart(node, idx);
              range.setEnd(node, idx + placeholder.length);
              const sel = window.getSelection();
              sel.removeAllRanges();
              sel.addRange(range);
              return true;
            }
            searchStart = afterIdx;
          }
        }
        return false;
      })()
    `,
    returnByValue: true,
  }, { sessionId: session.sessionId });

  return result.result.value;
}

async function pressDeleteKey(session: ChromeSession): Promise<void> {
  await session.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }, { sessionId: session.sessionId });
  await sleep(50);
  await session.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }, { sessionId: session.sessionId });
}

async function removeExtraEmptyLineAfterImage(session: ChromeSession): Promise<boolean> {
  const removed = await evaluate<boolean>(session, `
    (function() {
      const editor = document.querySelector(${JSON.stringify(BODY_EDITOR_SELECTOR)});
      if (!editor) return false;

      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return false;

      let node = sel.anchorNode;
      if (!node) return false;
      let element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
      if (!element || !editor.contains(element)) return false;

      const isEmptyParagraph = (el) => {
        if (!el || el.tagName !== 'P') return false;
        const text = (el.textContent || '').trim();
        if (text.length > 0) return false;
        return el.querySelectorAll('img, figure, video, iframe').length === 0;
      };

      const hasImage = (el) => {
        if (!el) return false;
        return !!el.querySelector('img, figure img, picture img');
      };

      const placeCursorAfter = (el) => {
        if (!el) return;
        const range = document.createRange();
        range.setStartAfter(el);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      };

      // Case 1: caret is inside an empty paragraph right after an image block.
      const emptyPara = element.closest('p');
      if (emptyPara && editor.contains(emptyPara) && isEmptyParagraph(emptyPara)) {
        const prev = emptyPara.previousElementSibling;
        if (prev && hasImage(prev)) {
          emptyPara.remove();
          placeCursorAfter(prev);
          return true;
        }
      }

      // Case 2: caret is on the image block itself; remove the next empty paragraph.
      const imageBlock = element.closest('figure, p');
      if (imageBlock && editor.contains(imageBlock) && hasImage(imageBlock)) {
        const next = imageBlock.nextElementSibling;
        if (next && isEmptyParagraph(next)) {
          next.remove();
          placeCursorAfter(imageBlock);
          return true;
        }
      }

      return false;
    })()
  `);

  if (removed) console.log('[wechat] Removed extra empty line after image.');
  return removed;
}

async function getBodyImageCount(session: ChromeSession): Promise<number> {
  return await evaluate<number>(session, `
    (function() {
      const editor = document.querySelector(${JSON.stringify(BODY_EDITOR_SELECTOR)});
      if (!editor) return 0;
      return Array.from(editor.querySelectorAll('img')).filter((img) => !img.classList.contains('ProseMirror-separator')).length;
    })()
  `);
}

async function waitForBodyImageCount(session: ChromeSession, minimumCount: number, timeoutMs = 45_000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const count = await getBodyImageCount(session);
    if (count >= minimumCount) return true;
    await sleep(500);
  }
  return false;
}

export async function pasteBodyImageFromClipboard(session: ChromeSession, context: string): Promise<void> {
  await prepareEditorPasteTarget(session, context);
  const beforeCount = await getBodyImageCount(session);
  await pasteFromClipboardInEditor(session);
  if (!await waitForBodyImageCount(session, beforeCount + 1)) throw new Error(`Image paste failed: ${context}`);
}

interface DraftSaveStatus {
  appmsgid: string;
  isLoading: boolean;
  submitText: string;
  url: string;
  messages: string[];
}

async function getDraftSaveStatus(session: ChromeSession): Promise<DraftSaveStatus> {
  const raw = await evaluate<string>(session, `
    (function() {
      const submit = document.querySelector('#js_submit');
      const button = submit?.querySelector('button');
      const url = location.href;
      const appmsgid = new URL(url).searchParams.get('appmsgid') || '';
      const messages = Array.from(document.querySelectorAll('.weui-desktop-toast, .weui-desktop-toptips, .js_tips'))
        .map((el) => (el.innerText || el.textContent || '').trim())
        .filter(Boolean);
      return JSON.stringify({
        appmsgid,
        isLoading: !!submit?.classList.contains('btn_loading') || !!button?.disabled,
        submitText: (submit?.innerText || '').trim(),
        url,
        messages
      });
    })()
  `);
  return JSON.parse(raw || '{}') as DraftSaveStatus;
}

async function waitForDraftSaved(session: ChromeSession, timeoutMs = 60_000): Promise<string> {
  const start = Date.now();
  let lastStatus: DraftSaveStatus | null = null;

  while (Date.now() - start < timeoutMs) {
    lastStatus = await getDraftSaveStatus(session);
    if (lastStatus.appmsgid && !lastStatus.isLoading) return lastStatus.appmsgid;

    const relevantFailure = lastStatus.messages.find((message) => /保存.*失败|草稿.*失败|save.*fail/i.test(message));
    if (relevantFailure) throw new Error(`Draft save failed: ${relevantFailure}`);

    await sleep(1000);
  }

  throw new Error(`Draft save did not complete${lastStatus ? `: ${JSON.stringify(lastStatus)}` : ''}`);
}

export async function postArticle(options: ArticleOptions): Promise<void> {
  const { title, content, htmlFile, author, summary, images = [], cover, submit = false, profileDir, cdpPort } = options;
  let { contentImages = [] } = options;
  let effectiveTitle = title || '';
  let effectiveAuthor = author || '';
  let effectiveSummary = summary || '';
  let effectiveHtmlFile = htmlFile;

  if (content !== undefined && htmlFile) throw new Error("Use either --content or --html, not both");
  if (htmlFile && fs.existsSync(htmlFile)) {
    console.log(`[wechat] Parsing HTML: ${htmlFile}`);
    const meta = parseHtmlMeta(htmlFile);
    effectiveTitle = effectiveTitle || meta.title;
    effectiveAuthor = effectiveAuthor || meta.author;
    effectiveSummary = effectiveSummary || meta.summary;
    effectiveHtmlFile = htmlFile;
    if (meta.contentImages.length > 0) {
      contentImages = meta.contentImages;
    }
    console.log(`[wechat] Title: ${effectiveTitle || '(empty)'}`);
    console.log(`[wechat] Author: ${effectiveAuthor || '(empty)'}`);
    console.log(`[wechat] Summary: ${effectiveSummary || '(empty)'}`);
    console.log(`[wechat] Found ${contentImages.length} images to insert`);
  }

  if (effectiveTitle && effectiveTitle.length > 64) throw new Error(`Title too long: ${effectiveTitle.length} chars (max 64)`);
  if (!content && !effectiveHtmlFile) throw new Error('Either --content or --html is required');

  if (cover) {
    if (!fs.existsSync(cover) || !fs.statSync(cover).isFile()) throw new Error(`Cover file not found or not a regular file: ${cover} (browser mode accepts a local file path)`);
    const coverExt = path.extname(cover).toLowerCase();
    if (!COVER_IMAGE_EXTENSIONS.has(coverExt)) {
      throw new Error(`Unsupported cover image type: ${coverExt || '(none)'} (supported: ${Array.from(COVER_IMAGE_EXTENSIONS).join(', ')})`);
    }
  }

  let cdp: CdpConnection;
  let chrome: ReturnType<typeof import('node:child_process').spawn> | null = null;

  // Try connecting to existing Chrome: explicit port > auto-detect > launch new
  const portToTry = cdpPort ?? await findExistingChromeDebugPort(profileDir);
  if (portToTry) {
    const existing = await tryConnectExisting(portToTry);
    if (existing) {
      console.log(`[cdp] Connected to existing Chrome on port ${portToTry}`);
      cdp = existing;
    } else {
      console.log(`[cdp] Port ${portToTry} not available, launching new Chrome...`);
      const launched = await launchChrome(WECHAT_URL, profileDir);
      cdp = launched.cdp;
      chrome = launched.chrome;
    }
  } else {
    const launched = await launchChrome(WECHAT_URL, profileDir);
    cdp = launched.cdp;
    chrome = launched.chrome;
  }

  try {
    console.log('[wechat] Waiting for page load...');
    await sleep(3000);

    let session: ChromeSession;
    if (!chrome) {
      // Reusing existing Chrome: find an already-logged-in tab (has token in URL)
      const allTargets = await cdp.send<{ targetInfos: Array<{ targetId: string; url: string; type: string }> }>('Target.getTargets');
      const wechatTab = selectWechatTab(allTargets.targetInfos);

      if (wechatTab) {
        console.log(`[wechat] Reusing existing tab: ${wechatTab.url.substring(0, 80)}...`);
        const { sessionId: reuseSid } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId: wechatTab.targetId, flatten: true });
        await cdp.send('Page.enable', {}, { sessionId: reuseSid });
        await cdp.send('Runtime.enable', {}, { sessionId: reuseSid });
        await cdp.send('DOM.enable', {}, { sessionId: reuseSid });
        session = { cdp, sessionId: reuseSid, targetId: wechatTab.targetId };

        // Navigate to home if not already there
        const currentUrl = await evaluate<string>(session, 'window.location.href');
        if (new URL(currentUrl).pathname !== '/cgi-bin/home') {
          console.log('[wechat] Navigating to home...');
          const homeUrl = new URL('cgi-bin/home', WECHAT_URL);
          homeUrl.searchParams.set('t', 'home/index');
          homeUrl.searchParams.set('lang', 'zh_CN');
          const token = new URL(currentUrl).searchParams.get('token');
          if (token) homeUrl.searchParams.set('token', token);
          await evaluate(session, `window.location.href = ${JSON.stringify(homeUrl.href)}`);
          await sleep(5000);
        }
      } else {
        // No WeChat tab found, create one
        console.log('[wechat] No WeChat tab found, opening...');
        await cdp.send('Target.createTarget', { url: WECHAT_URL });
        await sleep(5000);
        session = await getPageSession(cdp, 'mp.weixin.qq.com');
      }
    } else {
      session = await getPageSession(cdp, 'mp.weixin.qq.com');
    }

    const url = await evaluate<string>(session, 'window.location.href');
    if (!url.includes('/cgi-bin/')) {
      const hasTelegram = !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
      console.log(`[wechat] Not logged in. Please scan QR code...${hasTelegram ? ' (sending to Telegram)' : ''}`);
      const loggedIn = await waitForLogin(session);
      if (!loggedIn) throw new Error('Login timeout');
    }
    console.log('[wechat] Logged in.');
    await sleep(5000);

    // Wait for menu to be ready
    const menuReady = await waitForElement(session, '.new-creation__menu', 40_000);
    if (!menuReady) throw new Error('Home page menu did not load');

    const targets = await cdp.send<{ targetInfos: Array<{ targetId: string; url: string; type: string }> }>('Target.getTargets');
    const initialIds = new Set(targets.targetInfos.map(t => t.targetId));

    await clickMenuByText(session, '文章');
    await sleep(3000);

    const editorTargetId = await waitForNewTab(cdp, initialIds, 'mp.weixin.qq.com');
    console.log('[wechat] Editor tab opened.');

    const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId: editorTargetId, flatten: true });
    session = { cdp, sessionId, targetId: editorTargetId };

    await cdp.send('Page.enable', {}, { sessionId });
    await cdp.send('Runtime.enable', {}, { sessionId });
    await cdp.send('DOM.enable', {}, { sessionId });

    // Wait for editor elements to fully load
    console.log('[wechat] Waiting for editor to load...');
    const editorLoaded = await waitForElement(session, '#title', 30_000);
    if (!editorLoaded) throw new Error('Editor did not load (#title not found)');
    await waitForElement(session, BODY_EDITOR_SELECTOR, 15_000);
    await sleep(2000);

    if (effectiveTitle) {
      console.log('[wechat] Filling title...');
      await evaluate(session, `(function() { const el = document.querySelector('#title'); el.focus(); el.value = ${JSON.stringify(effectiveTitle)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    }

    if (effectiveAuthor) {
      console.log('[wechat] Filling author...');
      await evaluate(session, `(function() { const el = document.querySelector('#author'); el.focus(); el.value = ${JSON.stringify(effectiveAuthor)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    }

    await sleep(500);

    if (effectiveTitle) {
      const actualTitle = await evaluate<string>(session, `document.querySelector('#title')?.value || ''`);
      if (actualTitle === effectiveTitle) {
        console.log('[wechat] Title verified OK.');
      } else {
        console.warn(`[wechat] Title verification failed. Expected: "${effectiveTitle}", got: "${actualTitle}"`);
      }
    }

    console.log('[wechat] Clicking on editor...');
    await clickElement(session, BODY_EDITOR_SELECTOR);
    await sleep(1000);

    console.log('[wechat] Ensuring editor focus...');
    await clickElement(session, BODY_EDITOR_SELECTOR);
    await sleep(500);

    if (effectiveHtmlFile && fs.existsSync(effectiveHtmlFile)) {
      console.log(`[wechat] Copying rendered HTML content from: ${effectiveHtmlFile}`);
      await prepareEditorPasteTarget(session, 'body content paste', { clickEditor: true });
      await copyHtmlFromBrowser(cdp, effectiveHtmlFile, contentImages);
      await prepareEditorPasteTarget(session, 'HTML clipboard paste', { clickEditor: true });
      await pasteFromClipboardInEditor(session);
      await sleep(3000);
      await verifyTitleUnchangedBeforeSave(session, effectiveTitle);

      const editorHasContent = await evaluate<boolean>(session, `
        (function() {
          const editor = document.querySelector(${JSON.stringify(BODY_EDITOR_SELECTOR)});
          if (!editor) return false;
          const text = editor.innerText?.trim() || '';
          return text.length > 0;
        })()
      `);
      if (editorHasContent) {
        console.log('[wechat] Body content verified OK.');
      } else {
        throw new Error('Body content verification failed: editor appears empty after paste.');
      }

      if (contentImages.length > 0) {
        console.log(`[wechat] Inserting ${contentImages.length} images...`);
        for (let i = 0; i < contentImages.length; i++) {
          const img = contentImages[i]!;
          console.log(`[wechat] [${i + 1}/${contentImages.length}] Processing: ${img.placeholder}`);

          const found = await selectAndReplacePlaceholder(session, img.placeholder);
          if (!found) {
            throw new Error(`Placeholder not found: ${img.placeholder}`);
          }

          await sleep(500);

          console.log('[wechat] Deleting placeholder with Backspace...');
          await pressDeleteKey(session);
          await sleep(200);

          console.log(`[wechat] Pasting image: ${path.basename(img.localPath)}`);
          await copyImageToClipboard(img.localPath);
          await pasteBodyImageFromClipboard(session, `inline image paste: ${img.localPath}`);
          await sleep(1000);
          await verifyTitleUnchangedBeforeSave(session, effectiveTitle);
          await removeExtraEmptyLineAfterImage(session);
        }
        console.log('[wechat] All images inserted.');
      }
    } else if (content) {
      for (const img of images) {
        if (!fs.existsSync(img)) throw new Error(`Image file not found: ${img}`);
        console.log(`[wechat] Pasting image: ${img}`);
        await copyImageToClipboard(img);
        await pasteBodyImageFromClipboard(session, `leading image paste: ${img}`);
        await verifyTitleUnchangedBeforeSave(session, effectiveTitle);
        await sleep(1000);
        await removeExtraEmptyLineAfterImage(session);
      }

      console.log('[wechat] Typing content...');
      await prepareEditorPasteTarget(session, 'content typing');
      await typeText(session, content);
      await sleep(1000);

      const editorHasContent = await evaluate<boolean>(session, `
        (function() {
          const editor = document.querySelector(${JSON.stringify(BODY_EDITOR_SELECTOR)});
          if (!editor) return false;
          const text = editor.innerText?.trim() || '';
          return text.length > 0;
        })()
      `);
      if (editorHasContent) {
        console.log('[wechat] Body content verified OK.');
      } else {
        console.warn('[wechat] Body content verification failed: editor appears empty after typing.');
      }
    }

    if (effectiveSummary) {
      console.log(`[wechat] Filling summary (after content paste): ${effectiveSummary}`);
      await evaluate(session, `
        (function() {
          const el = document.querySelector('#js_description');
          if (!el) return;
          el.focus();
          el.select();
          el.value = ${JSON.stringify(effectiveSummary)};
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          el.dispatchEvent(new Event('blur', { bubbles: true }));
        })()
      `);
      await sleep(500);

      const actualSummary = await evaluate<string>(session, `document.querySelector('#js_description')?.value || ''`);
      if (actualSummary === effectiveSummary) {
        console.log('[wechat] Summary verified OK.');
      } else {
        console.warn(`[wechat] Summary verification failed. Expected: "${effectiveSummary}", got: "${actualSummary}"`);
      }
    }

    if (cover) {
      await setCoverFromFile(session, cover);
    }

    await verifyTitleUnchangedBeforeSave(session, effectiveTitle);

    console.log('[wechat] Saving as draft...');
    await evaluate(session, `document.querySelector('#js_submit button').click()`);
    const appmsgid = await waitForDraftSaved(session);
    console.log(`[wechat] Draft saved successfully! appmsgid: ${appmsgid}`);

    console.log('[wechat] Done. Browser window left open.');
  } finally {
    cdp.close();
  }
}

function printUsage(): never {
  console.log(`Save an article draft using literal text or existing HTML.

Usage:
  bun wechat-article.ts --title "标题" --content "原文内容" [--image image.png] [--cover cover.png]
  bun wechat-article.ts --html article.html [--title "标题"] [--cover cover.png]

Options:
  --title <text>     Title (required for text input)
  --content <text>   Literal body text; no Markdown rendering or truncation
  --html <path>      Existing HTML; mutually exclusive with --content
  --author <name>    Author
  --summary <text>   Summary
  --image <path>     Body image; repeatable (with --content)
  --cover <path>     Cover image file; uploaded and set before the draft is saved
  --submit          Accepted for compatibility; article mode always saves a draft
  --profile <dir>    Chrome profile directory
  --account <alias>  Select account
  --cdp-port <port>  Reuse existing Chrome debug port

Text is inserted unchanged. Images supplied with --image precede the text.
Existing HTML is rendered in Chrome, copied and pasted into the body editor.
Images are pasted from the system clipboard. No Markdown conversion, themes or link rewriting.
The --cover file is uploaded through the editor's image library and cropped automatically.
This flow replaces clipboard contents; avoid manual clipboard changes while it runs.
`);
  process.exit(0);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === '--help' || args[0] === '-h') printUsage();

  const images: string[] = [];
  let title: string | undefined;
  let content: string | undefined;
  let htmlFile: string | undefined;
  let author: string | undefined;
  let summary: string | undefined;
  let submit = false;
  let profileDir: string | undefined;
  let cdpPort: number | undefined;
  let accountAlias: string | undefined;
  let cover: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--title' && args[i + 1]) title = args[++i];
    else if (arg === '--content' && args[i + 1]) content = args[++i];
    else if (arg === '--html' && args[i + 1]) htmlFile = args[++i];
    else if (arg === '--author' && args[i + 1]) author = args[++i];
    else if (arg === '--summary' && args[i + 1]) summary = args[++i];
    else if (arg === '--image' && args[i + 1]) images.push(args[++i]!);
    else if (arg === '--submit') submit = true;
    else if (arg === '--cover' && args[i + 1]) cover = args[++i];
    else if (arg === '--profile' && args[i + 1]) profileDir = args[++i];
    else if (arg === '--account' && args[i + 1]) accountAlias = args[++i];
    else if (arg === '--cdp-port' && args[i + 1]) cdpPort = parseInt(args[++i]!, 10);
    else throw new Error(`Unknown option or missing value: ${arg}. Use --content for literal text.`);
  }

  const extConfig = loadWechatExtendConfig();
  const resolved = resolveAccount(extConfig, accountAlias);
  if (resolved.name) console.log(`[wechat] Account: ${resolved.name} (${resolved.alias})`);

  if (!author && resolved.default_author) author = resolved.default_author;

  if (!profileDir && resolved.alias) {
    profileDir = resolved.chrome_profile_path || getAccountProfileDir(resolved.alias);
  }

  if (!htmlFile && !title) { console.error('Error: --title is required (or use --html)'); process.exit(1); }
  if (!htmlFile && !content) { console.error('Error: --content or --html is required'); process.exit(1); }

  await postArticle({ title: title || '', content, htmlFile, author, summary, images, cover, submit, profileDir, cdpPort });
}

function isDirectExecution(): boolean {
  try {
    return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch { return false; }
}
if (isDirectExecution()) {
  await main().then(() => {
    process.exit(0);
  }).catch((err) => {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
