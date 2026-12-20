// Quick manual probe: load a QA scenario and dump state/exceptions/screenshot.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CDP = process.env.DSHGO_CDP || 'http://127.0.0.1:9333';
const PAGE = process.env.DSHGO_PREVIEW || pathToFileURL(path.join(__dirname, '..', 'app', 'src', 'main', 'assets', 'ui', 'index.html')).href;
const qa = process.argv[2] || 'chat_empty';
const out = process.argv[3] || path.join(__dirname, '..', 'docs', 'screenshots', 'probe.png');
const width = parseInt(process.argv[4] || '412', 10);
const height = parseInt(process.argv[5] || '915', 10);
const list = await (await fetch(CDP + '/json/list')).json();
const page = list.find(p => p.type === 'page');
if (!page) throw new Error('no page target');
const ws = new WebSocket(page.webSocketDebuggerUrl);
const pending = new Map(); let seq = 0; const exceptions = []; const logs = [];
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') exceptions.push(m.params.exceptionDetails.text + ' ' + (m.params.exceptionDetails.exception?.description || ''));
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push((m.params.args || []).map(a => a.value || a.description || '').join(' '));
};
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function ev(expr) { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result ? r.result.value : undefined; }
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
await send('Page.navigate', { url: PAGE + '?qa=' + encodeURIComponent(qa) });
await sleep(2000);
let state = null, title = null, bodyH = null;
try { state = await ev('window.__dshgoTest ? window.__dshgoTest.getState() : null'); } catch (e) { state = { error: String(e) }; }
try { title = await ev('document.title'); bodyH = await ev('document.getElementById("app").getBoundingClientRect().height'); } catch (e) {}
let shot = null;
try { shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true }); fs.writeFileSync(out, Buffer.from(shot.data, 'base64')); } catch (e) { console.log('screenshot error', e.message); }
console.log(JSON.stringify({ qa, title, bodyH, exceptions, logs, state }, null, 2));
ws.close();
