// Capture curated screenshots from the preview build (headless Edge via CDP).
// The demo cards used in QA screenshots come from preview-cards.js and are NOT shipped in the APK.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CDP = process.env.DSHGO_CDP || 'http://127.0.0.1:9333';
const PAGE = process.env.DSHGO_PREVIEW || pathToFileURL(path.join(__dirname, '..', 'app', 'src', 'main', 'assets', 'ui', 'index.html')).href;
const OUT = process.env.DSHGO_SHOTS || path.join(__dirname, '..', 'docs', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });

const list = await (await fetch(CDP + '/json/list')).json();
const page = list.find(p => p.type === 'page');
if (!page) throw new Error('No CDP page target');
const ws = new WebSocket(page.webSocketDebuggerUrl);
const pending = new Map(); let seq = 0; const exceptions = [];
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails.text + ' ' + (m.params.exceptionDetails.exception?.description || ''));
};
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result ? r.result.value : undefined;
}
async function waitReady() {
  const t0 = Date.now();
  while (Date.now() - t0 < 12000) {
    try {
      const ok = await ev('(() => { const s = window.__dshgoTest && window.__dshgoTest.getState(); return !!(s && s.bootHidden && s.engine === "ready"); })()');
      if (ok) return;
    } catch (e) {}
    await sleep(120);
  }
  throw new Error('app did not become ready');
}
async function setViewport(width, height, mobile) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
}
async function goto(qa) {
  await send('Page.navigate', { url: PAGE + (qa ? '?qa=' + encodeURIComponent(qa) : '') });
  await sleep(500);
  await waitReady();
  await ev('document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true');
  await sleep(350);
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.data, 'base64'));
  console.log('  captured', name + '.png');
}

try {
  await send('Page.enable'); await send('Runtime.enable');
  await setViewport(412, 915, true);
  await send('Page.navigate', { url: PAGE });
  await sleep(600);
  await ev('localStorage.clear(); location.reload();');
  await sleep(500);
  await waitReady();

  console.log('Mobile screenshots (412x915)');
  const mobile = [
    ['01-chat-plain', 'chat_seed'],
    ['03-tavern-cards-plain', 'tavern_cards'],
    ['05-tavern-room-plain', 'tavern_room'],
    ['07-tavern-no-presets-plain', 'tavern_empty'],
    ['09-character-editor-plain', 'character_edit'],
    ['11-settings-plain', 'settings'],
    ['13-api-plain', 'style_plain_api'],
    ['19-chat-empty-plain', 'chat_empty'],
    ['21-settings-plain-lively', 'style_plain_motion_lively'],
    ['23-chat-endfield', 'style_endfield_chat'],
    ['24-tavern-cards-endfield', 'style_endfield_cards'],
    ['25-tavern-room-endfield', 'style_endfield_tavern'],
    ['26-tavern-no-presets-endfield', 'style_endfield_empty'],
    ['27-character-editor-endfield', 'style_endfield_edit'],
    ['28-settings-endfield', 'style_endfield_settings'],
    ['29-api-endfield', 'style_endfield_api'],
    ['30-chat-empty-endfield', 'style_endfield_chat_empty'],
    ['31-settings-endfield-lively', 'style_endfield_motion_lively'],
    ['35-websearch-endfield', 'style_endfield_websearch'],
    ['37-websearch-plain', 'style_plain_websearch'],
    ['38-history-plain', 'drawer_plain'],
    ['39-history-endfield', 'drawer_endfield'],
    ['41-markdown-plain', 'md_plain'],
    ['42-markdown-endfield', 'md_endfield'],
    ['40-chat-bg-plain', 'chat_bg_plain']
  ];
  for (const [name, qa] of mobile) { await goto(qa); await shot(name); }

  console.log('Desktop screenshots (1100x820)');
  await setViewport(1100, 820, false);
  const desktop = [
    ['15-desktop-chat-plain', 'chat_seed'],
    ['32-desktop-chat-endfield', 'style_endfield_chat'],
    ['33-desktop-tavern-endfield', 'style_endfield_tavern'],
    ['34-desktop-settings-endfield', 'style_endfield_settings']
  ];
  for (const [name, qa] of desktop) { await goto(qa); await shot(name); }

  if (exceptions.length) throw new Error('Page exceptions during screenshots: ' + exceptions.join(' | '));
  console.log('Screenshots captured:', (mobile.length + desktop.length), '→', OUT);
  ws.close();
} catch (e) {
  console.error('SCREENSHOT FAILURE:', e && e.stack ? e.stack : e);
  ws.close();
  process.exit(1);
}
