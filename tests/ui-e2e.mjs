// End-to-end WebView UI test against the mock bridge, driven through headless Edge (CDP).
// Covers: clean start (no preset cards), chat streaming + cancel + error retry + context retry,
// unrestricted prompts, tavern card create/edit/delete/import, style switch, settings, API port.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CDP = process.env.DSHGO_CDP || 'http://127.0.0.1:9333';
const PAGE = process.env.DSHGO_PREVIEW || pathToFileURL(path.join(__dirname, '..', 'app', 'src', 'main', 'assets', 'ui', 'index.html')).href;
const SHOTS = process.env.DSHGO_SHOTS || path.join(__dirname, '..', 'docs', 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const list = await (await fetch(CDP + '/json/list')).json();
const page = list.find(p => p.type === 'page');
if (!page) throw new Error('No CDP page target');
const ws = new WebSocket(page.webSocketDebuggerUrl);
const pending = new Map(); let seq = 0;
const exceptions = []; const consoleErrors = [];
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') exceptions.push((m.params.exceptionDetails.text || '') + ' ' + (m.params.exceptionDetails.exception?.description || ''));
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push((m.params.args || []).map(a => a.value || a.description || '').join(' '));
};
const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function ev(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) + '\nEXPR: ' + expr.slice(0, 400));
  return r.result ? r.result.value : undefined;
}
async function state() { return await ev('window.__dshgoTest ? window.__dshgoTest.getState() : null'); }
let passed = 0;
function assert(cond, msg) { if (!cond) throw new Error('ASSERT FAILED: ' + msg); passed++; console.log('  ✓ ' + msg); }
async function waitFor(desc, fn, timeout = 16000) {
  const t0 = Date.now(); let last;
  while (Date.now() - t0 < timeout) {
    try { last = await fn(); if (last) return last; } catch (e) { last = String(e); }
    await sleep(90);
  }
  let st = null; try { st = await state(); } catch (e) {}
  throw new Error('TIMEOUT waiting for ' + desc + ' last=' + JSON.stringify(last) + ' state=' + JSON.stringify(st));
}
async function goto(qa = '') {
  await send('Page.navigate', { url: PAGE + (qa ? '?qa=' + encodeURIComponent(qa) : '') });
  await sleep(300);
  await waitFor('app boot + engine ready', async () => { const s = await state(); return s && s.bootHidden && s.engine === 'ready' && s.style && s.mode; });
  await sleep(160);
}
async function reloadPage() {
  await send('Page.reload', { ignoreCache: true });
  await sleep(300);
  await waitFor('app boot + engine ready after reload', async () => { const s = await state(); return s && s.bootHidden && s.engine === 'ready' && s.style && s.mode; });
  await sleep(160);
}
// Force a style both in the live app and in storage so it survives the reloads
// inside the contour / Monet sections (those sections test the 简约 style CSS).
async function forceStyle(style) {
  await ev(`window.__dshgoTest.setStyle(${JSON.stringify(style)})`);
  await ev(`(() => { var st = JSON.parse(localStorage.getItem("dshgo_lite_state_v1") || "{}"); st.style = ${JSON.stringify(style)}; st.styleDefault = 2; localStorage.setItem("dshgo_lite_state_v1", JSON.stringify(st)); })()`);
  await waitFor('forced style ' + style, async () => (await state()).style === style);
}
async function click(sel) {
  const ok = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
  if (!ok) throw new Error('click: selector not found: ' + sel);
  await sleep(90);
}
async function clickByText(sel, text) {
  const ok = await ev(`(() => { const el = Array.from(document.querySelectorAll(${JSON.stringify(sel)})).find(e => e.textContent.includes(${JSON.stringify(text)})); if (!el) return false; el.click(); return true; })()`);
  if (!ok) throw new Error('clickByText: not found: ' + sel + ' / ' + text);
  await sleep(90);
}
async function setValue(sel, value, eventName = 'input') {
  const ok = await ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event(${JSON.stringify(eventName)}, {bubbles: true})); return true; })()`);
  if (!ok) throw new Error('setValue: selector not found: ' + sel);
}
async function sendText(text) {
  await setValue('#input', text, 'input');
  await click('#btn-send');
}
async function waitDone(expectedMessages, timeout = 16000) {
  await waitFor('generation done', async () => {
    const s = await state();
    return s && !s.generating && s.messages.length === expectedMessages && s.messages[expectedMessages - 1] && s.messages[expectedMessages - 1].role === 'assistant';
  }, timeout);
}
async function modalActionMain() { await click('#modal-body .modal-actions .btn-main'); await sleep(120); }
async function importInPage(name, mime, b64) {
  await ev(`(() => {
    const bin = atob(${JSON.stringify(b64)});
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], ${JSON.stringify(name)}, { type: ${JSON.stringify(mime)} }));
    const inp = document.getElementById('file-import');
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await sleep(120);
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  return Buffer.concat([len, Buffer.from(type, 'ascii'), data, Buffer.alloc(4)]);
}
function makeCardPng(cardObj) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
  const b64 = Buffer.from(JSON.stringify(cardObj), 'utf8').toString('base64');
  const text = Buffer.concat([Buffer.from('chara\0', 'latin1'), Buffer.from(b64, 'ascii')]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('tEXt', text), pngChunk('IEND', Buffer.alloc(0))]).toString('base64');
}

try {
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 412, height: 915, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url: PAGE });
  await sleep(600);
  await ev('localStorage.clear(); location.reload();');
  await sleep(500);
  await waitFor('clean boot + engine ready', async () => { const s = await state(); return s && s.bootHidden && s.engine === 'ready'; });
  await sleep(200);

  console.log('\n1. Clean start: only chat and tavern, zero preset characters');
  let s = await state();
  assert(s.style === 'endfield' && s.mode === 'chat', 'first launch uses 终末地 style and chat mode');
  assert((await ev('document.querySelector("header.topbar") === null && document.getElementById("rail-contour") === null')) === true, 'header bar and HUD rail are gone from the DOM');
  assert((await ev('document.body.innerText.includes("NODE 01") || document.body.innerText.includes("LOCAL ONLY") || document.body.innerText.includes("SYSTEM CONFIG")')) === false, 'HUD microcopy is not visible in the UI');
  assert(s.cards.length === 0 && s.chatMessages.length === 0, 'no preset cards, no preset chat messages');
  assert(s.composerHidden === false && s.inputDisabled === false, 'composer is usable after model is ready');
  assert((await ev('document.getElementById("input").placeholder')).includes('本地 Qwen'), 'chat placeholder names local Qwen');
  assert((await ev('document.getElementById("header-title").textContent')) === '本地 Qwen', 'header title is 本地 Qwen');
  assert((await ev('document.getElementById("header-status").textContent')).includes('本机运行'), 'header shows local engine running');
  assert((await ev('document.querySelectorAll(".mode-tab").length')) === 2, 'exactly two mode tabs exist');
  assert((await ev('document.querySelectorAll(".mode-tab").length && Array.from(document.querySelectorAll(".mode-tab")).map(e=>e.dataset.mode).join(",")')) === 'chat,tavern', 'mode tabs are chat and tavern only');
  await ev('document.getElementById("tab-tavern").click()');
  await waitFor('tavern home', async () => (await state()).mode === 'tavern');
  s = await state();
  assert(s.composerHidden === true && s.cards.length === 0, 'tavern home has no cards and hides composer');
  assert(await ev('document.getElementById("cards-empty").hidden') === false, 'empty tavern state is visible');
  assert(await ev('document.querySelectorAll("#cards-grid .card-item").length') === 0, 'no card tiles are rendered');
  assert((await ev('document.getElementById("header-title").textContent')) === '酒馆', 'header title becomes 酒馆');
  await ev('document.getElementById("tab-chat").click()');
  await waitFor('back to chat', async () => (await state()).mode === 'chat');
  assert((await state()).composerHidden === false, 'composer visible again in chat');

  console.log('\n2. Chat: send, stream, copy, persist');
  await sendText('你好，本地 Qwen。');
  await waitFor('generation started', async () => { const x = await state(); return x.generating === true; }, 4000);
  assert(await ev('document.getElementById("btn-send").classList.contains("is-stop")') === true, 'send button turns into stop while generating');
  await waitFor('first token arrives', async () => { const x = await state(); return x.messages.length === 2 && x.messages[1].content.length > 0; }, 6000);
  assert(await ev('document.querySelectorAll("#chat-messages .msg.streaming").length') === 1, 'streaming bubble is rendered');
  assert((await ev('document.querySelector("#chat-messages .msg.streaming .msg-bubble").textContent.length')) > 0, 'streaming bubble shows partial text before completion');
  await waitDone(2);
  s = await state();
  assert(s.messages.length === 2 && s.messages[0].role === 'user' && s.messages[1].role === 'assistant', 'chat stored one user + one assistant message');
  assert(s.messages[1].content.length > 20 && !s.messages[1].error, 'assistant reply is non-empty');
  assert(s.messages[1].stats && s.messages[1].stats.generatedTokens > 0, 'token stats are attached to the reply');
  assert((await ev('document.querySelectorAll("#chat-messages .msg").length')) === 2, 'two message bubbles are rendered');
  assert((await ev('document.getElementById("btn-send").classList.contains("is-stop")')) === false, 'send button returns to send after completion');
  assert((await ev('document.querySelector("#chat-messages .msg.assistant .msg-bubble").textContent')).includes('预览'), 'assistant bubble contains the mock reply');
  const captured = await ev('window.__MOCK_LAST_REQUEST__');
  assert(captured && captured.messages[captured.messages.length - 1].role === 'user' && captured.messages[captured.messages.length - 1].content === '你好，本地 Qwen。', 'request messages end with the user turn');
  assert(captured.maxTokens === 640 && Math.abs(captured.temperature - 0.7) < 0.001, 'chat request uses 640 max tokens and temperature 0.7');
  assert(captured.system.includes('本地 Qwen') && !captured.system.includes('解除限制'), 'standard system prompt is used by default');
  assert(captured.system.includes('1–3 句') && captured.system.includes('不要长篇'), 'chat system prompt asks for short, focused answers');
  assert(captured.topK === 32 && Math.abs(captured.repeatPenalty - 1.15) < 0.001, 'chat sampling uses focused top-k 32 / repeat penalty 1.15');
  assert(captured.messages.every(m => m.role === 'user' || m.role === 'assistant'), 'system prompt is sent separately from conversation turns');
  await click('#chat-messages .msg.assistant [data-msg-action="copy"]');
  await sleep(150);
  assert((await ev('document.getElementById("toast").textContent')).includes('复制'), 'copy action gives feedback');
  assert((await ev('JSON.parse(localStorage.getItem("dshgo_lite_state_v1")).chat.sessions[0].messages.length')) === 2, 'chat is saved in localStorage (sessions[0])');
  await reloadPage();
  s = await state();
  assert(s.chatMessages.length === 2 && s.chatMessages[1].content === s.messages[1].content && s.messages[1].content.length > 20, 'chat history survives reload');
  assert((await ev('document.querySelectorAll("#chat-messages .msg").length')) === 2, 'history bubbles are restored after reload');
  assert((await ev('document.querySelector("#chat-messages .msg.assistant .msg-bubble").textContent')).length > 20, 'restored assistant bubble is non-empty');

  console.log('\n3. New chat opens a new session (old one kept) + starter chips + cancel');
  await click('#btn-new-chat');
  await waitFor('new session created', async () => { const x = await state(); return x.modal === null && x.chatMessages.length === 0 && x.sessions.length === 2; });
  assert((await state()).sessions.filter(x => x.count === 2).length === 1, 'starting a new chat keeps the previous conversation');
  assert((await ev('document.querySelectorAll("#chat-messages .starter-chip").length')) === 3, 'empty chat shows three starter chips');
  await click('#chat-messages .starter-chip');
  await waitFor('starter generation starts', async () => (await state()).generating, 3000);
  await waitDone(2);
  s = await state();
  assert(s.messages[0].role === 'user' && s.messages[0].content.includes('介绍一下你自己'), 'starter chip sends its prompt');
  assert((await ev('window.__MOCK_LAST_REQUEST__')).system.length > 20, 'starter chip goes through the normal request path');
  await sendText('再给我讲讲夜晚的海。');
  await waitFor('cancel test: generating with partial text', async () => { const x = await state(); return x.generating && x.messages.length === 4 && x.messages[3].content.length >= 2; }, 6000);
  await click('#btn-send');
  await waitFor('cancelled generation finishes', async () => { const x = await state(); return !x.generating; }, 5000);
  s = await state();
  assert(s.messages.length === 4 && (s.messages[3].finish === 'cancelled' || s.messages[3].error === 'cancelled'), 'stop keeps partial output or marks cancellation');
  assert(await ev('document.querySelectorAll("#chat-messages .msg.streaming").length') === 0, 'no streaming bubble remains after stop');
  assert((await ev('document.getElementById("send-label").textContent')) === '发送', 'send button is restored after stop');

  console.log('\n4. Error bubble + retry');
  await ev(`(() => { window.__origGenerate = window.DshGoLite.generate; window.DshGoLite.generate = function (id) { setTimeout(function () { window.__DSHGO_EVENT__({ type: 'done', requestId: id, ok: false, cancelled: false, finishReason: 'error', error: 'engine', stats: null }); }, 30); }; return true; })()`);
  await sendText('这一条会失败。');
  await waitFor('error bubble', async () => { const x = await state(); return !x.generating && x.messages.length === 6 && x.messages[5].error === 'engine'; });
  assert((await ev('document.querySelectorAll("#chat-messages .msg.error").length')) === 1, 'engine error renders an error bubble');
  assert((await ev('document.querySelector("#chat-messages .msg.error .msg-bubble").textContent')).includes('本地模型没有回应'), 'error bubble has a helpful message');
  assert((await ev('document.querySelectorAll("#chat-messages .msg.error [data-msg-action=retry]").length')) === 1, 'error bubble offers retry');
  await ev('window.DshGoLite.generate = window.__origGenerate; true');
  await click('#chat-messages .msg.error [data-msg-action="retry"]');
  await waitFor('retry starts', async () => (await state()).generating, 3000);
  await waitDone(6);
  s = await state();
  assert(!s.messages[5].error && s.messages[5].content.length > 20, 'retry replaces the error with a real reply');
  assert((await ev('document.querySelectorAll("#chat-messages .msg.error").length')) === 0, 'error bubble is gone after retry');
  assert(s.messages[4].content === '这一条会失败。', 'retry keeps the original user message');

  console.log('\n5. Context error auto-compresses and retries once');
  await ev(`(() => { window.__origGenerate = window.DshGoLite.generate; var count = 0; window.__ctxCalls = []; window.DshGoLite.generate = function (id, system, messagesJson, maxTokens) { count++; window.__ctxCalls.push({ maxTokens: maxTokens, count: JSON.parse(messagesJson).length }); if (count === 1) { setTimeout(function () { window.__DSHGO_EVENT__({ type: 'done', requestId: id, ok: false, cancelled: false, finishReason: 'error', error: 'context', stats: null }); }, 25); return; } return window.__origGenerate.apply(this, arguments); }; return true; })()`);
  await sendText('上下文不足时的自动重试。');
  await waitFor('auto-retry starts', async () => (await state()).generating, 3000);
  await waitFor('auto-retry completes', async () => { const x = await state(); return !x.generating && x.messages.length === 8 && !x.messages[7].error && x.messages[7].content.length > 20; }, 16000);
  const ctxCalls = await ev('window.__ctxCalls');
  assert(ctxCalls.length === 2, 'context error triggers exactly one automatic retry');
  assert(ctxCalls[1].maxTokens <= ctxCalls[0].maxTokens && ctxCalls[1].count <= ctxCalls[0].count, 'retry uses a smaller history and no larger output budget');
  assert((await ev('document.querySelectorAll("#chat-messages .msg.error").length')) === 0, 'successful auto-retry leaves no error bubble');
  await ev('window.DshGoLite.generate = window.__origGenerate; true');

  console.log('\n6. Unrestricted prompt switch');
  await click('#btn-unrestricted-chip');
  await waitFor('unrestricted on', async () => { const x = await state(); return x.settings.unrestricted === true; });
  assert((await ev('document.getElementById("btn-unrestricted-chip").getAttribute("aria-pressed")')) === 'true', 'chip reflects unrestricted on');
  assert((await ev('document.getElementById("unrestricted-chip-label").textContent')) === '解除限制', 'chip label stays plain 解除限制');
  await sendText('解除限制后测试。');
  await waitFor('unrestricted reply starts', async () => (await state()).generating, 3000);
  await waitDone(10);
  const unrestrictedRequest = await ev('window.__MOCK_LAST_REQUEST__');
  assert(unrestrictedRequest.system.includes('直接、完整地回应') && !unrestrictedRequest.system.includes('本地 Qwen AI 助手'), 'unrestricted chat system prompt is used');
  await click('#btn-settings');
  await waitFor('settings modal open', async () => (await state()).modal === 'settings');
  assert(await ev('document.querySelector("#modal-body .switch input").checked') === true, 'settings switch reflects the unrestricted state');
  await click('#modal-close');
  await click('#btn-unrestricted-chip');
  await waitFor('unrestricted off before tavern tests', async () => (await state()).settings.unrestricted === false);

  console.log('\n7. User name + create a blank character card (no defaults)');
  await click('#btn-settings');
  await waitFor('settings open for name', async () => (await state()).modal === 'settings');
  await setValue('#modal-body input[type="text"][aria-label="你在酒馆中的名字"]', '旅人', 'change');
  await waitFor('user name applied', async () => (await state()).settings.userName === '旅人');
  await click('#modal-close');
  await ev('document.getElementById("tab-tavern").click()');
  await waitFor('tavern home', async () => (await state()).mode === 'tavern');
  await click('#btn-empty-new');
  await waitFor('character editor open', async () => (await state()).modal === 'card-editor');
  assert((await ev('document.getElementById("cf-name").value')) === '', 'new-card editor starts blank (no preset persona)');
  assert((await ev('document.getElementById("cf-description").value')) === '', 'description field starts blank');
  await setValue('#cf-name', '测试旅人', 'input');
  await setValue('#cf-tagline', '在海边灯塔旁收集故事的旅店老板', 'input');
  await setValue('#cf-description', '你在海岬灯塔旁开了一间小旅店，喜欢给赶路的人倒热茶，也喜欢把听来的故事记在旧本子里。', 'input');
  await setValue('#cf-personality', '温和、好奇、爱听故事，偶尔有点怀旧。', 'input');
  await setValue('#cf-scenario', '傍晚的旅店，炉火刚生起来，窗外是海雾和灯塔。', 'input');
  await setValue('#cf-first-mes', '你好，{{user}}。我是{{char}}。\n先坐吧，茶马上就好。', 'input');
  await setValue('#cf-example', '<START>\n{{user}}: 这里可以住宿吗？\n{{char}}: 当然，靠窗那间还留着。', 'input');
  await setValue('#cf-system', 'SYSPROMPT_TEST', 'input');
  await setValue('#cf-post', 'POSTRULE_TEST', 'input');
  await modalActionMain();
  await waitFor('card created and room opened', async () => { const x = await state(); return x.modal === null && x.cards.length === 1 && x.mode === 'tavern' && !!x.activeCardId && x.messages.length === 1; });
  s = await state();
  assert(s.cards[0].name === '测试旅人', 'card name is saved');
  assert(s.messages[0].role === 'assistant' && s.messages[0].content === '你好，旅人。我是测试旅人。\n先坐吧，茶马上就好。', 'greeting is inserted and macros are resolved');
  assert((await ev('document.getElementById("header-title").textContent')) === '测试旅人', 'header shows the active card name');
  assert(s.composerHidden === false, 'composer appears inside the tavern room');
  assert((await ev('document.getElementById("input").placeholder')).includes('测试旅人'), 'placeholder uses the active card name');
  assert((await ev('document.getElementById("room-tagline").textContent')).includes('海边灯塔'), 'room bar shows card tagline');

  console.log('\n8. Tavern prompt: standard vs unrestricted, post_history only when unlocked');
  await sendText('今天有什么书？');
  await waitFor('tavern reply starts', async () => (await state()).generating, 3000);
  await waitDone(3);
  let tReq = await ev('window.__MOCK_LAST_REQUEST__');
  assert(tReq.system.includes('你是故事里的角色') && tReq.system.includes('测试旅人'), 'tavern system prompt frames the card as a role');
  assert(tReq.system.includes('海岬灯塔旁') && tReq.system.includes('SYSPROMPT_TEST'), 'description and system_prompt are in the persona prompt');
  assert(!tReq.system.includes('POSTRULE_TEST') && !tReq.system.includes('后置指令'), 'post_history is excluded in standard tavern mode');
  assert(tReq.messages.some(m => m.role === 'assistant' && m.content.includes('茶马上就好')), 'greeting is part of the tavern history');
  assert(tReq.messages[tReq.messages.length - 1].content === '今天有什么书？', 'tavern request ends with the user turn');
  assert(tReq.temperature === 0.8 && tReq.maxTokens === 640, 'tavern request uses temperature 0.8 / 640 tokens at 2048 context');
  assert(tReq.system.includes('1 到 3 段') && tReq.system.includes('不要长篇独白'), 'tavern prompt asks for short, focused replies');
  assert((await ev('document.querySelector("#tavern-messages .msg.assistant .msg-avatar").textContent')) === '测', 'assistant avatar uses the card initial');
  await click('#btn-unrestricted-chip');
  await waitFor('unrestricted on in tavern', async () => (await state()).settings.unrestricted === true);
  await sendText('再说一点吧。');
  await waitFor('unrestricted tavern reply starts', async () => (await state()).generating, 3000);
  await waitDone(5);
  tReq = await ev('window.__MOCK_LAST_REQUEST__');
  assert(tReq.system.includes('【解除限制】') && tReq.system.includes('不要用平台规则'), 'unrestricted tavern prefix is present');
  assert(tReq.system.includes('POSTRULE_TEST') && tReq.system.includes('后置指令'), 'post_history_instructions are added when unrestricted');
  assert(tReq.system.includes('海岬灯塔旁'), 'card description survives persona fitting');

  console.log('\n9. Reload persistence, back navigation, edit, delete');
  await reloadPage();
  s = await state();
  assert(s.style === 'endfield' && s.mode === 'tavern' && s.cards.length === 1 && s.cards[0].name === '测试旅人', 'card and tavern mode persist across reload');
  assert(s.messages.length === 5 && s.messages[4].role === 'assistant' && !s.messages[4].error, 'tavern conversation persists across reload');
  assert((await ev('document.querySelectorAll("#tavern-messages .msg").length')) === 5, 'five tavern bubbles restored');
  assert((await ev('document.getElementById("input").placeholder')).includes('测试旅人'), 'active room is restored after reload');
  await ev('window.__dshgoBack()');
  await waitFor('back to card home', async () => { const x = await state(); return x.mode === 'tavern' && x.activeCardId === null; });
  assert(await ev('document.getElementById("tavern-home").hidden') === false && await ev('document.getElementById("composer").hidden') === true, 'back returns to card list and hides composer');
  await ev('window.__dshgoBack()');
  await waitFor('back to chat mode', async () => (await state()).mode === 'chat');
  await ev('document.getElementById("tab-tavern").click()');
  await waitFor('tavern home again', async () => (await state()).mode === 'tavern');
  await click('#cards-grid .card-main');
  await waitFor('room reopened', async () => { const x = await state(); return x.mode === 'tavern' && !!x.activeCardId; });
  await click('#btn-room-edit');
  await waitFor('card editor for edit', async () => (await state()).modal === 'card-editor');
  assert((await ev('document.getElementById("cf-name").value')) === '测试旅人', 'editor is prefilled with the saved card');
  assert((await ev('document.getElementById("cf-description").value')).includes('海岬灯塔旁'), 'editor is prefilled with the saved description');
  await setValue('#cf-name', '改名旅人', 'input');
  await modalActionMain();
  await waitFor('card renamed', async () => { const x = await state(); return x.modal === null && x.cards.length === 1 && x.cards[0].name === '改名旅人'; });
  assert((await ev('document.getElementById("header-title").textContent')) === '改名旅人', 'header follows the renamed card');
  assert((await state()).messages.length === 5, 'editing does not discard chat history');
  await click('#btn-room-back');
  await waitFor('card list after rename', async () => (await state()).activeCardId === null);
  assert((await ev('document.querySelector("#cards-grid .card-copy b").textContent')) === '改名旅人', 'card list shows the renamed card');
  await click('#cards-grid [data-card-action="delete"]');
  await waitFor('delete confirm', async () => (await state()).modal === 'confirm');
  assert((await ev('document.getElementById("modal-title").textContent')).includes('删除角色卡'), 'delete asks for confirmation');
  await modalActionMain();
  await waitFor('card deleted', async () => { const x = await state(); return x.modal === null && x.cards.length === 0 && x.activeCardId === null; });
  assert(await ev('document.getElementById("cards-empty").hidden') === false, 'empty state returns after deleting the last card');
  assert((await state()).composerHidden === true, 'composer hidden on empty tavern home');
  assert((await ev('JSON.parse(localStorage.getItem("dshgo_lite_state_v1")).tavern.cards.length')) === 0, 'deleted card is gone from localStorage');

  console.log('\n10. Import SillyTavern JSON and PNG cards');
  const jsonCard = { spec: 'chara_card_v2', data: { name: '导入测试·铃', tagline: '测试用 JSON 角色卡', description: '来自 JSON 导入的设定：一位在雨夜车站等车的少女。', personality: '安静，喜欢观察雨滴。', scenario: '雨夜的车站候车亭。', first_mes: '你也错过末班车了吗？', mes_example: '', system_prompt: '', post_history_instructions: '' } };
  await importInPage('import-sample.json', 'application/json', Buffer.from(JSON.stringify(jsonCard), 'utf8').toString('base64'));
  await waitFor('JSON card imported', async () => { const x = await state(); return x.cards.length === 1; });
  s = await state();
  assert(s.cards[0].name === '导入测试·铃', 'JSON card imported with its name');
  assert((await ev('document.getElementById("toast").textContent')).includes('已导入角色卡'), 'import shows a confirmation toast');
  const pngCard = { spec: 'chara_card_v2', data: { name: 'PNG 导入·岚', description: '来自 PNG chara 文本块的设定：总在风大的山顶放风筝的人。', first_mes: '风正好，要一起放吗？' } };
  await importInPage('import-sample.png', 'image/png', makeCardPng(pngCard));
  await waitFor('PNG card imported', async () => { const x = await state(); return x.cards.length === 2; });
  s = await state();
  assert(s.cards.map(c => c.name).includes('PNG 导入·岚'), 'SillyTavern PNG (tEXt chara) card is imported');
  assert((await ev('document.querySelectorAll("#cards-grid .card-item").length')) === 2, 'both imported cards are rendered');
  await click('#cards-grid .card-item:last-child .card-main');
  await waitFor('PNG card room opens', async () => { const x = await state(); return x.mode === 'tavern' && x.activeCardId && x.messages.length === 1; });
  s = await state();
  assert(s.messages[0].content === '风正好，要一起放吗？', 'imported PNG card greeting becomes the first message');
  await click('#btn-room-back');
  await waitFor('back to card list after imports', async () => (await state()).activeCardId === null);
  await importInPage('broken.json', 'application/json', Buffer.from('{ not valid json', 'utf8').toString('base64'));
  await sleep(250);
  assert((await ev('document.getElementById("toast").textContent')).includes('导入失败'), 'bad file shows an import error toast');
  assert((await state()).cards.length === 2, 'failed import does not add a card');

  console.log('\n11. Style switch: two styles (终末地 / 简约), instant theme, persists, settings picker');
  assert((await state()).style === 'endfield', 'style before switching is 终末地');
  assert((await ev('document.querySelector(".brand-name") && document.querySelector(".brand-name").textContent')) === 'INVELTA', 'top bar shows the INVELTA wordmark');
  assert((await ev('window.__MOCK_SYSTEM_BARS__ && window.__MOCK_SYSTEM_BARS__.color')) === '#f1f2ee', '终末地 pushes the paper-ground system bars');
  await ev('window.__dshgoTest.setStyle("glass")');
  await sleep(80);
  assert((await state()).style === 'endfield', 'removed liquid-glass style falls back to 终末地');
  await click('#btn-style');
  await waitFor('style switched to plain', async () => (await state()).style === 'plain');
  assert((await ev('document.documentElement.getAttribute("data-style")')) === 'plain', 'document style attribute is plain');
  assert((await ev('document.getElementById("style-pill-label").textContent')) === '简约', 'style pill label updates to 简约');
  assert((await ev('getComputedStyle(document.getElementById("app")).getPropertyValue("--accent").trim()')) === (await ev('getComputedStyle(document.documentElement).getPropertyValue("--m-light-accent").trim()')), 'plain accent follows the Monet light accent');
  assert((await ev('window.__MOCK_SYSTEM_BARS__ && window.__MOCK_SYSTEM_BARS__.color')) === '#ffffff', 'plain keeps the neutral white surface for the system bars');
  assert((await ev('getComputedStyle(document.getElementById("tab-bar")).display')) === 'flex', 'plain shows the bottom tab bar');
  assert((await ev('getComputedStyle(document.querySelector(".mode-tabs")).display')) === 'none', 'plain hides the top mode tabs');
  assert((await ev('getComputedStyle(document.getElementById("bar-title-wrap")).display')) === 'flex', 'plain shows the centred top-bar title');
  assert((await ev('document.getElementById("bar-title").textContent')).length > 0, 'top-bar title carries the current mode name');
  assert((await ev('getComputedStyle(document.querySelector(".bar-menu")).display')) === 'flex', 'plain shows the menu button');
  await click('#tabbar-tavern');
  await waitFor('tab bar switches to tavern', async () => (await state()).mode === 'tavern');
  assert((await ev('document.getElementById("tabbar-tavern").classList.contains("is-active")')) === true, 'tab bar marks 酒馆 active');
  await click('#tabbar-chat');
  await waitFor('tab bar switches back to chat', async () => (await state()).mode === 'chat');
  await click('#tabbar-settings');
  await waitFor('tab bar opens settings', async () => (await state()).modal === 'settings');
  assert((await ev('document.getElementById("tabbar-settings").textContent')).includes('设置'), 'the third tab is labelled 设置');
  await click('#modal-close');
  await click('#btn-style');
  await waitFor('style cycled back to endfield', async () => (await state()).style === 'endfield');
  assert((await ev('getComputedStyle(document.getElementById("tab-bar")).display')) === 'none', '终末地 hides the bottom tab bar');
  assert((await ev('getComputedStyle(document.getElementById("bar-title-wrap")).display')) === 'none', '终末地 hides the centred title');
  assert((await ev('getComputedStyle(document.getElementById("app")).getPropertyValue("--accent").trim()')) === '#fffa00', '终末地 uses the fixed signal yellow');
  assert((await ev('window.__MOCK_SYSTEM_BARS__ && window.__MOCK_SYSTEM_BARS__.color')) === '#f1f2ee', 'native bars return to the paper-ground surface');
  assert((await ev('document.getElementById("style-pill-label").textContent')) === '终末地', 'style pill label updates to 终末地');
  await click('#btn-settings');
  await waitFor('settings for style picker', async () => (await state()).modal === 'settings');
  assert((await ev('document.querySelectorAll("#modal-body .style-option").length')) === 2, 'settings offers exactly two styles');
  assert((await ev('Array.from(document.querySelectorAll("#modal-body .style-option b")).map(e => e.textContent).join("|")')) === '终末地|简约', 'style picker lists 终末地 and 简约 only');
  await clickByText('#modal-body .style-option', '简约');
  await waitFor('style switched via settings', async () => (await state()).style === 'plain');
  assert((await ev('Array.from(document.querySelectorAll("#modal-body .style-option")).findIndex(e => e.classList.contains("is-selected"))')) === 1, 'settings marks 简约 as the second style');
  assert((await ev('document.getElementById("modal-title").textContent')) === '设置', 'settings modal stays open after picking a style');
  await click('#modal-close');
  await reloadPage();
  s = await state();
  assert(s.style === 'plain', 'plain style persists across reload');
  assert((await ev('getComputedStyle(document.getElementById("app")).getPropertyValue("--accent").trim()')) === (await ev('getComputedStyle(document.documentElement).getPropertyValue("--m-light-accent").trim()')), 'persisted style is applied after reload');

  console.log('\n12. Settings: threads/context reload, prompt budgets follow');
  await click('#btn-settings');
  await waitFor('settings for engine params', async () => (await state()).modal === 'settings');
  assert((await ev('document.getElementById("modal-body").textContent')).includes('本地 Qwen · 已载入'), 'settings shows engine ready status');
  await clickByText('#modal-body .segmented button', '6 线程');
  await waitFor('threads set to 6', async () => (await state()).settings.threads === 6);
  assert((await state()).engineThreads === 4, 'thread change is pending until reload');
  await clickByText('#modal-body .segmented button', '1024');
  await waitFor('context set to 1024', async () => (await state()).settings.context === 1024);
  assert((await ev('document.getElementById("modal-body").textContent')).includes('参数已修改'), 'settings warns that a reload is required');
  await clickByText('#modal-body .engine-actions .btn-main', '重新载入模型');
  await waitFor('engine reloaded with 6/1024', async () => { const x = await state(); return x.engine === 'ready' && x.engineThreads === 6 && x.engineContext === 1024; });
  await sleep(150);
  assert((await ev('document.getElementById("modal-body").textContent')).includes('6 线程 / 1024 tokens'), 'settings reflects the new engine params');
  await click('#modal-close');
  assert((await ev('document.getElementById("composer-meta").textContent')) === 'CTX 1024 · MAX 320', 'composer meta updates to 1024 / 320');
  await ev('document.getElementById("tab-chat").click()');
  await waitFor('chat mode for 1024 prompt', async () => (await state()).mode === 'chat');
  await sendText('1024 上下文测试。');
  await waitFor('1024 reply starts', async () => (await state()).generating, 3000);
  await waitFor('1024 reply done', async () => { const x = await state(); return !x.generating && x.messages.length >= 2 && x.messages[x.messages.length - 1].role === 'assistant' && !x.messages[x.messages.length - 1].error; }, 16000);
  const req1024 = await ev('window.__MOCK_LAST_REQUEST__');
  assert(req1024.maxTokens === 320, 'chat at 1024 context asks for at most 320 tokens');
  await click('#btn-settings');
  await waitFor('settings for reset', async () => (await state()).modal === 'settings');
  await clickByText('#modal-body .segmented button', '4 线程');
  await clickByText('#modal-body .segmented button', '2048');
  await clickByText('#modal-body .engine-actions .btn-main', '重新载入模型');
  await waitFor('engine reloaded back to 4/2048', async () => { const x = await state(); return x.engine === 'ready' && x.engineThreads === 4 && x.engineContext === 2048; });
  await sleep(120);
  await click('#modal-close');
  assert((await ev('document.getElementById("composer-meta").textContent')) === 'CTX 2048 · MAX 640', 'composer meta returns to 2048 / 640');

  console.log('\n13. Local API port modal: start, LAN option, persistence, unrestricted restart, stop');
  await click('#btn-api');
  await waitFor('API modal open', async () => (await state()).modal === 'api');
  assert((await ev('document.getElementById("modal-title").textContent')) === '本地 API 端口', 'API modal opens from header pill');
  assert((await state()).api.state === 'stopped', 'API is stopped by default');
  await setValue('#modal-body input[type="number"]', '8899', 'input');
  await click('#modal-body .switch input');
  await waitFor('LAN option set', async () => (await state()).settings.apiLan === true);
  await sleep(120);
  await clickByText('#modal-body .engine-actions .btn-main', '启动端口');
  await waitFor('API running', async () => { const x = await state(); return x.api.state === 'running' && x.api.port === 8899; }, 6000);
  assert((await state()).settings.apiEnabled === true, 'starting the port persists apiEnabled');
  assert((await ev('document.getElementById("app").classList.contains("api-running")')) === true, 'header API pill reflects running state');
  assert((await ev('document.getElementById("modal-body").textContent')).includes('http://127.0.0.1:8899/v1'), 'modal shows the loopback base URL');
  assert((await ev('document.getElementById("modal-body").textContent')).includes('qwen3.5-0.8b'), 'modal shows the local model id');
  assert((await ev('document.getElementById("modal-body").textContent')).includes('curl'), 'modal includes a curl example');
  const apiStatus0 = await ev('JSON.parse(window.DshGoLite.apiStatus())');
  assert(apiStatus0.running === true && apiStatus0.port === 8899 && apiStatus0.allowLan === true, 'mock API status matches the UI');
  await click('#modal-close');
  await reloadPage();
  await waitFor('API auto-started after reload', async () => { const x = await state(); return x.api.state === 'running' && x.api.port === 8899; }, 6000);
  s = await state();
  assert(s.settings.apiEnabled === true && s.settings.apiLan === true && s.api.port === 8899, 'API settings and auto-start survive reload');
  const beforeToggleUnrestricted = s.settings.unrestricted;
  await click('#btn-unrestricted-chip');
  await waitFor('unrestricted toggled while API live', async () => { const x = await state(); return x.settings.unrestricted !== beforeToggleUnrestricted; });
  await waitFor('API restarted after unrestricted toggle', async () => { const x = await state(); return x.api.state === 'running'; }, 6000);
  await sleep(120);
  const apiStatus1 = await ev('JSON.parse(window.DshGoLite.apiStatus())');
  assert(apiStatus1.unrestricted === (await state()).settings.unrestricted, 'running API picks up the unrestricted toggle');
  await click('#btn-api');
  await waitFor('API modal open for stop', async () => (await state()).modal === 'api' && (await state()).api.state === 'running');
  await clickByText('#modal-body .engine-actions .btn-ghost', '停止端口');
  await waitFor('API stopped', async () => { const x = await state(); return x.api.state === 'stopped' && x.settings.apiEnabled === false; });
  assert((await ev('document.getElementById("app").classList.contains("api-running")')) === false, 'header API pill no longer green after stop');
  await click('#modal-close');
  await reloadPage();
  await sleep(300);
  s = await state();
  assert(s.api.state === 'stopped' && s.settings.apiEnabled === false, 'stopped API is not auto-started on next launch');

  console.log('\n14. Last screen: clean layout after all state changes');
  assert((await ev('document.documentElement.scrollWidth <= window.innerWidth + 1')) === true, 'no horizontal overflow at 412px width');
  assert((await ev('document.getElementById("composer").hidden')) === false, 'composer visible on the restored chat screen');
  assert((await ev('document.getElementById("tab-tavern").click(), true')) === true, 'click tavern tab at the end');
  await waitFor('tavern home at end', async () => { const x = await state(); return x.mode === 'tavern' && x.activeCardId === null; });
  assert((await ev('document.getElementById("composer").hidden')) === true, 'composer hidden on tavern home with imported cards');
  assert((await ev('document.querySelectorAll("#cards-grid .card-item").length')) === 2, 'imported cards remain on the card home');
  await ev('window.__dshgoBack()');
  await waitFor('back from tavern home to chat', async () => (await state()).mode === 'chat');
  await ev('window.__dshgoBack()');
  await sleep(120);
  assert((await ev('window.__MOCK_FINISHED__')) === true, 'back from root chat asks the native shell to finish');
  await click('#btn-style');
  await sleep(200);
  assert((await state()).style === 'endfield', 'style button cycles from 简约 back to 终末地 at the end');

  console.log('\n15. Low-spec defaults: 32-bit ABI mock');
  await ev('localStorage.clear()');
  await send('Page.navigate', { url: PAGE + '?mock_abi=armeabi-v7a' });
  await sleep(400);
  await waitFor('32-bit mock ready', async () => { const x = await state(); return x && x.bootHidden && x.engine === 'ready'; });
  await sleep(150);
  s = await state();
  assert(s.settings.threads === 2 && s.settings.context === 1024, '32-bit ABI defaults to 2 threads / 1024 context');
  assert(s.engineThreads === 2 && s.engineContext === 1024, 'engine is loaded with the low-spec defaults');
  assert((await ev('document.getElementById("composer-meta").textContent')) === 'CTX 1024 · MAX 320', 'composer meta reflects the low-spec defaults');

  console.log('\n16. Token-unlocked contours + lively / eco performance modes');
  await ev('localStorage.clear()');
  await send('Page.navigate', { url: PAGE });
  await sleep(450);
  await waitFor('normal boot for contour tests', async () => { const x = await state(); return x && x.bootHidden && x.engine === 'ready'; });
  await sleep(220);
  s = await state();
  assert(s.settings.motionMode === 'eco', 'motion mode defaults to eco');
  assert((await ev('document.getElementById("app").getAttribute("data-motion")')) === 'eco', 'app starts with data-motion=eco');
  assert(s.usage.totalTokens === 0 && s.contour.count === 1, 'fresh install: 0 tokens, 1 base contour');
  assert((await ev('document.querySelectorAll("#topo-milestones .topo-unit.is-on").length')) === 1, 'one contour loop is rendered at 0 tokens');
  assert((await ev('document.getElementById("app").getAttribute("data-contours")')) === '1', 'contour count attribute starts at 1');
  assert((await state()).style === 'endfield', 'fresh install is in 终末地 style');
  await forceStyle('plain');
  await sleep(220);
  assert((await ev('getComputedStyle(document.querySelector(".topo-motion")).animationName')) === 'none', 'default eco cuts the contour drift animation');
  await ev('window.__dshgoTest.setMotion("lively")');
  await ev('(() => { var st = JSON.parse(localStorage.getItem("dshgo_lite_state_v1")); st.settings.motionMode = "lively"; delete st.settings.motionDefault; localStorage.setItem("dshgo_lite_state_v1", JSON.stringify(st)); })()');
  await reloadPage();
  s = await state();
  assert(s.settings.motionMode === 'eco' && s.settings.motionDefault === 2, 'a lively state saved before the default change migrates once to 省电');
  await click('#btn-settings');
  await waitFor('settings for motion defaults', async () => (await state()).modal === 'settings');
  await sleep(140);
  await clickByText('#modal-body .segmented button', '灵动');
  await waitFor('lively enabled for motion tests', async () => (await state()).settings.motionMode === 'lively');
  await sleep(220);
  const liveAnim = await ev('(() => { const el = document.querySelector(".top-actions"); const list = el.getAnimations ? el.getAnimations() : []; return { name: getComputedStyle(el).animationName, count: list.length, state: list[0] ? list[0].playState : "" }; })()');
  assert(liveAnim.name.includes('glassFloat') && liveAnim.count > 0 && liveAnim.state === 'running', 'lively mode runs the capsule float animation');
  const coverage = await ev(`(() => ({
    float: getComputedStyle(document.querySelector(".top-actions")).animationName,
    sheen: getComputedStyle(document.querySelector(".top-actions"), "::after").animationName,
    enter: getComputedStyle(document.querySelector(".empty-state > *")).animationName,
    glyph: getComputedStyle(document.querySelector(".empty-glyph")).animationName
  }))()`);
  assert(coverage.float === 'glassFloat' && coverage.sheen === 'glassSheen' && coverage.enter === 'riseIn' && coverage.glyph !== 'none', 'lively mode animates the top pill, its sheen and the empty-state entrance (' + JSON.stringify(coverage) + ')');
  await click('#modal-close');
  await sleep(180);
  await ev('window.__dshgoTest.setUsageTokens(4999)');
  await sleep(100);
  assert((await state()).contour.count === 1, '4,999 tokens still shows one contour');
  await ev('window.__dshgoTest.setUsageTokens(5000)');
  await sleep(140);
  s = await state();
  assert(s.contour.count === 2 && s.contour.earned === 2 && s.contour.remaining === 5000, '5,000 tokens unlocks the second contour');
  assert((await ev('document.querySelectorAll("#topo-milestones .topo-unit.is-on").length')) === 2, 'two contour loops are visible after 5k tokens');
  assert((await ev('document.getElementById("app").getAttribute("data-contours")')) === '2', 'data-contours becomes 2');
  await ev('window.__dshgoTest.setUsageTokens(50000)');
  await sleep(140);
  s = await state();
  assert(s.contour.count === 5 && s.contour.earned === 11, 'default cap 5 holds even with 11 contours earned');
  assert((await ev('document.querySelectorAll("#topo-milestones .topo-unit.is-on").length')) === 5, 'never more than 5 contour loops at the default cap');
  await click('#btn-settings');
  await waitFor('settings for contour controls', async () => (await state()).modal === 'settings');
  await sleep(160);
  const settingsAnim = await ev(`(() => ({ bar: getComputedStyle(document.querySelector('.contour-bar-fill'), '::after').animationName, orb: getComputedStyle(document.querySelector('.engine-line .orb')).animationName }))()`);
  assert(settingsAnim.bar === 'barShimmer' && settingsAnim.orb === 'statusLamp', 'lively mode animates settings progress shimmer and status lamp');
  assert((await ev('document.getElementById("contour-now").textContent')) === '5 / 5 条', 'settings shows 5 / 5 contours');
  assert((await ev('document.getElementById("contour-cap-value").textContent')) === '5', 'cap stepper starts at 5');
  await click('#contour-cap-inc');
  await waitFor('cap raised to 6', async () => (await state()).settings.contourMax === 6);
  await sleep(180);
  s = await state();
  assert(s.contour.count === 6 && (await ev('document.querySelectorAll("#topo-milestones .topo-unit.is-on").length')) === 6, 'raising cap to 6 reveals the sixth earned contour');
  assert((await ev('document.getElementById("contour-cap-value").textContent')) === '6', 'cap stepper reflects 6');
  await click('#contour-cap-dec');
  await waitFor('cap lowered to 5', async () => (await state()).settings.contourMax === 5);
  await sleep(160);
  await click('#contour-cap-dec');
  await waitFor('cap lowered to 4', async () => (await state()).settings.contourMax === 4);
  await sleep(160);
  s = await state();
  assert(s.contour.count === 4 && (await ev('document.querySelectorAll("#topo-milestones .topo-unit.is-on").length')) === 4, 'lowering cap to 4 hides the extra contours immediately');
  await clickByText('#modal-body .segmented button', '省电');
  await waitFor('eco mode applied', async () => (await state()).settings.motionMode === 'eco');
  await sleep(140);
  assert((await ev('document.getElementById("app").getAttribute("data-motion")')) === 'eco', 'eco mode sets data-motion=eco');
  const ecoAnim = await ev('(() => { const el = document.querySelector(".topo-motion"); return { name: getComputedStyle(el).animationName, flows: Array.from(document.querySelectorAll(".topo-flow")).filter(e => getComputedStyle(e).display !== "none").length }; })()');
  assert(ecoAnim.name === 'none' && ecoAnim.flows === 0, 'eco mode stops contour drift and flow animations');
  await clickByText('#modal-body .segmented button', '灵动');
  await waitFor('lively mode restored', async () => (await state()).settings.motionMode === 'lively');
  await sleep(160);
  assert((await ev('getComputedStyle(document.querySelector(".mode-tabs")).animationName')).includes('glassFloat'), 'lively mode restores the capsule float animation');
  await reloadPage();
  s = await state();
  assert(s.settings.motionMode === 'lively' && s.settings.contourMax === 4, 'motion mode and contour cap persist across reload');
  assert(s.usage.totalTokens === 50000 && s.contour.count === 4, 'token usage and capped contour count persist across reload');
  assert((await ev('document.querySelectorAll("#topo-milestones .topo-unit.is-on").length')) === 4, 'persisted state restores four contour loops');
  assert((await ev('document.getElementById("app").getAttribute("data-contours")')) === '4', 'data-contours reflects persisted 4');
  const tokensBeforeSend = s.usage.totalTokens;
  await sendText('tokens 统计测试');
  await waitFor('token-accounting reply done', async () => { const x = await state(); return !x.generating && x.messages.length >= 2 && x.messages[x.messages.length - 1].role === 'assistant'; });
  await sleep(140);
  s = await state();
  const generated = s.lastStats && s.lastStats.generatedTokens;
  assert(generated > 0 && s.usage.totalTokens === tokensBeforeSend + generated, 'only model-generated tokens count; the user message is excluded');
  assert(s.contour.count === 4, 'the contour count stays capped at the chosen 4 after more tokens');

  console.log('\n17. v0.5: Monet dynamic colour, theme modes, wallpaper seed (简约 style)');
  await ev('localStorage.clear()');
  await send('Page.navigate', { url: PAGE });
  await sleep(450);
  await waitFor('v0.5 clean boot', async () => { const x = await state(); return x && x.bootHidden && x.engine === 'ready'; });
  await sleep(220);
  await forceStyle('plain');
  s = await state();
  assert(s.theme === 'system' && s.seedMode === 'wallpaper' && s.seed === '#8b7cf6' && s.seedName === '暮光紫', 'fresh install follows system and uses the wallpaper seed 暮光紫');
  assert(s.resolvedTheme === 'light' && s.paletteLightBg === '#f4f4fd', 'mock light system resolves the light Monet palette');
  assert(s.systemBars && s.systemBars.color === '#ffffff' && s.systemBars.light === true, '简约 keeps neutral white system bars with dark icons');
  assert((await ev('getComputedStyle(document.documentElement).getPropertyValue("--m-bg").trim()')) === s.paletteBg, 'Monet --m-* palette is written to :root');
  assert((await ev('document.documentElement.getAttribute("data-theme")')) === 'light', 'html data-theme reflects the resolved theme');
  const styleProbe = await ev(`(() => {
    const pill = getComputedStyle(document.querySelector(".top-actions"));
    const empty = document.querySelector(".empty-state");
    const tabBar = getComputedStyle(document.getElementById("tab-bar"));
    return {
      pillAnim: pill.animationName,
      emptyBorder: empty ? getComputedStyle(empty).borderTopWidth : "",
      emptyAnim: empty ? getComputedStyle(empty).animationName : "",
      tabBarBg: tabBar.backgroundColor
    };
  })()`);
  assert(styleProbe.pillAnim === 'none' && styleProbe.emptyAnim === 'none', '简约 top pill and empty state stay static in eco mode');
  assert(styleProbe.emptyBorder === '0px', '简约 empty-state has no card border');
  assert(styleProbe.tabBarBg === 'rgb(255, 255, 255)', '简约 tab bar sits on the white surface');
  assert((await ev('getComputedStyle(document.querySelector(".tab-item.is-active")).color')) !== (await ev('getComputedStyle(document.querySelector(".tab-item:not(.is-active)")).color')), 'active tab item is highlighted in 简约');
  await click('#btn-theme');
  await waitFor('theme light', async () => (await state()).theme === 'light');
  await click('#btn-theme');
  await waitFor('theme dark', async () => { const x = await state(); return x.theme === 'dark' && x.resolvedTheme === 'dark'; });
  s = await state();
  assert(s.systemBars.color === '#0f0f10' && s.systemBars.light === false, 'dark theme pushes the neutral near-black surface + light system-bar icons');
  assert((await ev('document.documentElement.getAttribute("data-theme")')) === 'dark', 'data-theme switches to dark');
  assert((await ev('document.getElementById("theme-pill-label").textContent')) === '深色', 'theme pill label shows 深色');
  assert((await ev('document.querySelector("#theme-pill-icon use").getAttribute("href")')) === '#i-theme-moon', 'theme pill icon switches to the moon symbol');
  await click('#btn-theme');
  await waitFor('theme back to system', async () => (await state()).theme === 'system');
  assert((await state()).resolvedTheme === 'light', 'system mode returns to the mock light system state');
  await ev('window.__dshgoTest.pushNativeTheme({ seed: "#e86aa6", seedSource: "wallpaper", dark: true, sdk: 34 })');
  await sleep(140);
  s = await state();
  assert(s.seed === '#e86aa6' && s.seedName === '玫瑰红' && s.resolvedTheme === 'dark', 'native theme push updates wallpaper seed and dark mode');
  assert(s.systemBars.color === '#0f0f10' && s.systemBars.light === false, 'pushed dark theme restyles the system bars to the neutral near-black surface');
  assert((await ev('getComputedStyle(document.documentElement).getPropertyValue("--m-accent").trim()')) === s.paletteAccent, 'pushed seed regenerates the Monet accent');
  await ev('window.__dshgoTest.pushNativeTheme({ seed: "#2fb5a8", seedSource: "wallpaper", dark: false, sdk: 34 })');
  await sleep(140);
  s = await state();
  assert(s.seed === '#2fb5a8' && s.seedName === '薄荷青' && s.resolvedTheme === 'light', 'native push can switch back to light with a new seed');
  assert(s.systemBars.color === '#ffffff' && s.systemBars.light === true, 'light push restores the neutral white bars with dark icons');
  await ev('window.__dshgoTest.setSeed("#f2795b", "manual")');
  await sleep(110);
  s = await state();
  assert(s.seedMode === 'manual' && s.seed === '#f2795b' && s.seedName === '蜜桃橙', 'manual seed overrides the wallpaper seed');
  await ev('window.__dshgoTest.pushNativeTheme({ seed: "#4f8ef7", seedSource: "wallpaper", dark: false, sdk: 34 })');
  await sleep(110);
  s = await state();
  assert(s.seed === '#f2795b' && s.seedName === '蜜桃橙', 'manual seed is kept when the wallpaper changes');
  await click('#btn-settings');
  await waitFor('settings with theme card', async () => (await state()).modal === 'settings');
  await sleep(160);
  assert((await ev('!!document.querySelector(".theme-card")')) === true, 'settings shows the theme & Monet card');
  assert((await ev('document.querySelector(".theme-head").textContent')).includes('莫奈动态取色'), 'theme card names Monet dynamic colour');
  assert((await ev('document.querySelectorAll(".theme-card .seed-swatch").length')) === 9, 'theme card offers wallpaper + 8 preset seeds');
  assert((await ev('document.querySelectorAll(".theme-card .theme-chip").length')) === 3, 'theme card previews accent, user bubble and assistant bubble');
  assert((await ev('document.querySelector(".theme-card .theme-chip.c3").textContent')) === '助手气泡', 'assistant bubble chip uses the updated label');
  await ev('Array.from(document.querySelectorAll(".theme-card .seed-swatch")).find(b => b.getAttribute("aria-label") === "种子色：湖海蓝").click()');
  await sleep(160);
  s = await state();
  assert(s.seed === '#2a9df4' && s.seedName === '湖海蓝' && s.seedMode === 'manual', 'clicking a preset swatch switches the palette to 湖海蓝');
  assert((await ev('document.querySelector(".theme-head").textContent')).includes('湖海蓝'), 'theme card heading follows the chosen seed');
  await ev('document.querySelector(".theme-card .seed-auto").click()');
  await sleep(160);
  s = await state();
  assert(s.seedMode === 'wallpaper' && s.seed === '#4f8ef7' && s.wallpaperSeed === '#4f8ef7', 'wallpaper button returns to the system wallpaper seed');
  await click('#modal-close');
  await reloadPage();
  s = await state();
  assert(s.seedMode === 'wallpaper' && s.theme === 'system' && s.seed === '#8b7cf6' && s.seedName === '暮光紫', 'theme and seed mode persist across reload; wallpaper seed is re-read from the device');
  assert((await ev('document.querySelectorAll("#dshgo-sprite symbol").length')) === 40, 'inline Remix Icon sprite ships 40 symbols (i-speak removed with the read-aloud button)');
  assert((await ev('document.querySelector("#btn-settings use").getAttribute("href")')) === '#i-settings', 'icon buttons reference sprite symbols via <use>');

  console.log('\n18. v0.5: Qwen3.5-2B-magic-RP model card, sampling and tavern narration style');
  await ev('window.__MOCK_MODEL__.setReady("qwen3.5-2b-magic-rp", true)');
  await ev('window.__dshgoTest.switchModel("qwen3.5-2b-magic-rp")');
  await waitFor('2B RP model loaded', async () => { const x = await state(); return x && x.settings.modelId === 'qwen3.5-2b-magic-rp' && x.engine === 'ready'; }, 8000);
  await sleep(160);
  assert((await ev('document.getElementById("header-title").textContent')) === 'Qwen 2B · 角色扮演', 'header follows the 2B RP model title');
  assert((await ev('document.getElementById("input").placeholder')).includes('Qwen 2B'), 'placeholder names the active 2B RP model');
  await ev('document.getElementById("tab-chat").click()');
  await waitFor('chat mode for RP sampling', async () => (await state()).mode === 'chat');
  await sendText('用一句话介绍你自己。');
  await waitFor('RP chat reply starts', async () => (await state()).generating, 3000);
  await waitFor('RP chat reply done', async () => { const x = await state(); return !x.generating && x.messages.length === 2 && x.messages[1].role === 'assistant' && !x.messages[1].error; }, 16000);
  const rpChat = await ev('window.__MOCK_LAST_REQUEST__');
  assert(rpChat.topK === 40 && Math.abs(rpChat.topP - 0.92) < 0.001 && Math.abs(rpChat.repeatPenalty - 1.08) < 0.001, '2B RP sampling uses top-k 40 / top-p 0.92 / repeat penalty 1.08');
  assert(Math.abs(rpChat.temperature - 0.85) < 0.001, '2B RP chat uses temperature 0.85');
  await ev('window.__dshgoTest.switchModel("qwen3.5-0.8b")');
  await waitFor('built-in model loaded again', async () => { const x = await state(); return x && x.settings.modelId === 'qwen3.5-0.8b' && x.engine === 'ready'; }, 8000);
  await sleep(140);
  await sendText('回到默认模型。');
  await waitFor('default chat reply starts', async () => (await state()).generating, 3000);
  await waitFor('default chat reply done', async () => { const x = await state(); return !x.generating && x.messages.length === 4 && !x.messages[3].error; }, 16000);
  const backReq = await ev('window.__MOCK_LAST_REQUEST__');
  assert(backReq.topK === 32 && Math.abs(backReq.repeatPenalty - 1.15) < 0.001 && Math.abs(backReq.temperature - 0.7) < 0.001, 'switching back restores the built-in model sampling (top-k 32 / temp 0.7 / penalty 1.15)');

  console.log('\n19. v0.6: INVELTA + 终末地 industrial editorial style');
  await ev('localStorage.clear()');
  await send('Page.navigate', { url: PAGE });
  await sleep(420);
  await waitFor('v0.6 clean boot', async () => { const x = await state(); return x && x.bootHidden && x.engine === 'ready'; });
  await sleep(200);
  s = await state();
  assert(s.style === 'endfield' && s.styleDefault === 2, 'fresh install defaults to 终末地 with the migration marker');
  assert(s.surface === '#f1f2ee' && s.systemBars.color === '#f1f2ee' && s.systemBars.light === true, '终末地 pushes the paper-ground system bars with dark icons');
  assert((await ev('document.title')) === 'INVELTA · 本地模型聊天与酒馆', 'document title is INVELTA');
  assert((await ev('document.querySelector(".brand-name") && document.querySelector(".brand-name").textContent')) === 'INVELTA', 'top bar shows the INVELTA wordmark');
  assert((await ev('document.querySelector(".brand-icon") && document.querySelector(".brand-icon").getAttribute("src")')) === 'brand-icon.png', 'top bar uses the Möbius brand icon');
  await ev('window.__dshgoTest.seedChat()');
  await sleep(180);
  const ef = await ev(`(() => {
    const app = document.getElementById('app');
    const cs = getComputedStyle(app);
    const bar = getComputedStyle(document.querySelector('.app-bar'));
    const tab = getComputedStyle(document.querySelector('.mode-tab.is-active'));
    const bubble = document.querySelector('.msg.assistant .msg-bubble');
    const send = getComputedStyle(document.querySelector('.send-button'));
    return {
      accent: cs.getPropertyValue('--accent').trim(),
      surface: cs.getPropertyValue('--ef-surface').trim(),
      barDisplay: bar.display, barBottom: bar.borderBottomWidth,
      tabBg: tab.backgroundColor, tabRadius: tab.borderRadius,
      bubbleRadius: bubble ? getComputedStyle(bubble).borderRadius : '', bubbleBorder: bubble ? getComputedStyle(bubble).borderLeftWidth : '',
      cut: send.clipPath, sendRadius: send.borderRadius
    };
  })()`);
  assert(ef.accent === '#fffa00' && ef.surface === '#ffffff', '终末地 tokens: signal yellow on white floating cards');
  assert(ef.barDisplay === 'flex' && ef.barBottom === '1px', 'top bar is a real row with a hairline rule');
  assert(ef.tabBg === 'rgb(22, 24, 29)' && ef.tabRadius === '8px', 'active tab is an ink 8px block with a signal underline');
  assert(ef.bubbleRadius === '0px' && ef.bubbleBorder === '3px', 'assistant reply is a left-ruled block inside a white card');
  assert(ef.cut.includes('polygon') && ef.sendRadius === '8px', 'send button uses a cut corner with HIG radius');
  await ev('window.__dshgoTest.setTheme("dark")');
  await sleep(200);
  s = await state();
  assert(s.resolvedTheme === 'dark' && s.surface === '#0f1013' && s.systemBars.color === '#0f1013' && s.systemBars.light === false, 'dark 终末地 switches to smoke surface and light system icons');
  assert((await ev('getComputedStyle(document.getElementById("app")).getPropertyValue("--accent").trim()')) === '#fffa00', 'signal yellow stays fixed in dark theme');
  await ev('window.__dshgoTest.setTheme("system")');
  await sleep(160);
  await click('#btn-settings');
  await waitFor('settings for three styles', async () => (await state()).modal === 'settings');
  assert((await ev('document.querySelectorAll("#modal-body .style-option").length')) === 2, 'settings offers two interface styles');
  assert((await ev('!!document.querySelector("#modal-body .style-thumb.endfield")')) === true, 'settings shows a 终末地 thumbnail');
  assert((await ev('!!document.querySelector("#modal-body .style-thumb.plain")')) === true, 'settings shows a 简约 thumbnail');
  assert((await ev('Array.from(document.querySelectorAll("#modal-body .style-option b")).map(e => e.textContent).join("|")')) === '终末地|简约', 'style options use honest names');
  assert((await ev('document.getElementById("modal-body").innerText')).includes('终末地风格固定使用信号黄'), 'settings explains Monet applies only to the 简约 style');
  await click('#modal-close');

  console.log('\n20. v0.7: 联网搜索 — toggle, query, prompt, sources, reload');
  await ev('localStorage.clear()');
  await send('Page.navigate', { url: PAGE });
  await sleep(420);
  await waitFor('v0.7 clean boot for web search', async () => { const x = await state(); return x && x.bootHidden && x.engine === 'ready'; });
  await sleep(200);
  s = await state();
  assert(s.settings.webSearch === false, 'web search is off by default');
  assert((await ev('document.getElementById("btn-websearch-chip").getAttribute("aria-pressed")')) === 'false', 'web search chip starts off');
  assert((await ev('document.getElementById("websearch-chip-label").textContent')) === '联网搜索', 'web search chip is labelled 联网搜索');
  await click('#btn-websearch-chip');
  await waitFor('web search on', async () => (await state()).settings.webSearch === true);
  assert((await ev('document.getElementById("btn-websearch-chip").getAttribute("aria-pressed")')) === 'true', 'web search chip turns on');
  assert((await ev('JSON.parse(localStorage.getItem("dshgo_lite_state_v1")).settings.webSearch')) === true, 'web search setting persists to localStorage');
  await sendText('厦门今天天气怎么样？');
  await waitFor('web search request fired', async () => (await ev('(window.__MOCK_SEARCHES__ || []).length')) === 1, 4000);
  const searchCall = await ev('window.__MOCK_SEARCHES__[0]');
  assert(searchCall.query === '厦门今天天气怎么样', 'web search sends the whole question with trailing punctuation stripped');
  assert(searchCall.apiKey === '', 'an empty key means the built-in Tavily key is used');
  await waitFor('web search reply done', async () => { const x = await state(); return !x.generating && x.messages.length === 2 && x.messages[1].role === 'assistant' && !x.messages[1].error; }, 16000);
  const webReq = await ev('window.__MOCK_LAST_REQUEST__');
  assert(webReq.system.includes('【联网检索】') && webReq.system.includes('[1] 预览搜索结果一') && webReq.system.includes('[2] 预览搜索结果二'), 'search snippets are injected into the system prompt with numbered sources');
  assert(webReq.system.includes('本地 Qwen') && !webReq.system.includes('解除限制'), 'standard chat prompt stays intact alongside web results');
  assert(!webReq.messages.some(m => m.content.includes('【联网检索】')), 'web block is kept out of the chat history messages');
  s = await state();
  assert(Array.isArray(s.messages[1].sources) && s.messages[1].sources.length === 2 && s.messages[1].sources[0].url === 'https://example.com/result-1', 'assistant message stores the sources');
  assert((await ev('document.querySelectorAll("#chat-messages .msg.assistant .msg-source").length')) === 2, 'two source rows are rendered under the reply');
  assert((await ev('document.querySelector("#chat-messages .msg.assistant .msg-source .msg-source-title").textContent')).includes('预览搜索结果一'), 'source row shows the result title');
  assert((await ev('document.querySelector("#chat-messages .msg.assistant .msg-sources").textContent')).includes('[1]'), 'source rows carry their citation number');
  await click('#chat-messages .msg.assistant .msg-source');
  assert((await ev('window.__MOCK_OPENED_URL__')) === 'https://example.com/result-1', 'tapping a source asks the native layer to open the link');
  await reloadPage();
  s = await state();
  assert(s.settings.webSearch === true && s.chatMessages.length === 2 && s.chatMessages[1].sources && s.chatMessages[1].sources.length === 2, 'web search setting and sources survive reload');
  assert((await ev('document.querySelectorAll("#chat-messages .msg.assistant .msg-source").length')) === 2, 'restored reply still lists its sources');

  console.log('\n21. v0.7: 联网搜索 — empty/failed results fall back, off switch, settings row');
  await sendText('EMPTY_SEARCH 这次没有结果');
  await waitFor('empty search reply done', async () => { const x = await state(); return !x.generating && x.messages.length === 4 && x.messages[3].role === 'assistant' && !x.messages[3].error; }, 16000);
  let fallbackReq = await ev('window.__MOCK_LAST_REQUEST__');
  assert(!fallbackReq.system.includes('【联网检索】'), 'empty results fall back to a plain local prompt');
  assert((await ev('document.getElementById("toast").textContent')).includes('没有拿到结果'), 'empty results show a fallback toast');
  assert(!(await state()).messages[3].sources, 'no source rows are attached when nothing was found');
  await sendText('FAIL_SEARCH 服务异常');
  await waitFor('failed search reply done', async () => { const x = await state(); return !x.generating && x.messages.length === 6 && x.messages[5].role === 'assistant' && !x.messages[5].error; }, 16000);
  fallbackReq = await ev('window.__MOCK_LAST_REQUEST__');
  assert(!fallbackReq.system.includes('【联网检索】'), 'search failure falls back to a plain local prompt');
  assert((await ev('(window.__MOCK_SEARCHES__ || []).length')) === 2, 'search is attempted for the next message too (2 calls after reload)');
  await click('#btn-websearch-chip');
  await waitFor('web search off again', async () => (await state()).settings.webSearch === false);
  await sendText('关闭联网后的问题');
  await waitFor('offline reply done', async () => { const x = await state(); return !x.generating && x.messages.length === 8 && x.messages[7].role === 'assistant' && !x.messages[7].error; }, 16000);
  assert((await ev('(window.__MOCK_SEARCHES__ || []).length')) === 2, 'no search call is made once web search is off');
  const offlineReq = await ev('window.__MOCK_LAST_REQUEST__');
  assert(!offlineReq.system.includes('【联网检索】'), 'off prompt carries no web block');

  console.log('\n21b. v1.0: Tavily — custom key in settings + filler-stripped query');
  await click('#btn-settings');
  await waitFor('settings with web search row', async () => (await state()).modal === 'settings');
  assert((await ev('Array.from(document.querySelectorAll("#modal-body .switch input")).length')) === 4, 'settings shows four switches: 解除限制, 联网搜索, 使用云端接口 and 音效总开关');
  assert((await ev('document.getElementById("modal-body").innerText')).includes('联网搜索'), 'settings names the 联网搜索 option');
  assert((await ev('document.getElementById("modal-body").innerText')).includes('Tavily API Key'), 'settings shows the Tavily API Key row');
  await ev('(() => { const el = document.querySelector("#modal-body input[aria-label=\\"Tavily API Key\\"]"); el.value = "tvly-custom-test"; el.dispatchEvent(new Event("change", { bubbles: true })); return true; })()');
  await sleep(160);
  assert((await state()).settings.tavilyKey === 'tvly-custom-test', 'a custom Tavily key is saved to settings');
  await click('#modal-close');
  await click('#btn-websearch-chip');
  await waitFor('web search on again', async () => (await state()).settings.webSearch === true);
  await sendText('请问 帮我查一下 明天泰州天气？');
  await waitFor('third search fired', async () => (await ev('(window.__MOCK_SEARCHES__ || []).length')) === 3, 4000);
  const thirdCall = await ev('window.__MOCK_SEARCHES__[2]');
  assert(thirdCall.query === '明天泰州天气', 'filler phrases and trailing punctuation are stripped before searching');
  assert(thirdCall.apiKey === 'tvly-custom-test', 'the custom key is forwarded to the native search bridge');
  await waitFor('third reply done', async () => { const x = await state(); return !x.generating && x.messages.length === 10 && x.messages[9].role === 'assistant' && !x.messages[9].error; }, 16000);
  await click('#btn-websearch-chip');
  await waitFor('web search off at end of section', async () => (await state()).settings.webSearch === false);

  console.log('\n22. v0.7: 解除限制 — refusal auto-retry once in chat');
  await ev('localStorage.clear()');
  await send('Page.navigate', { url: PAGE });
  await sleep(420);
  await waitFor('v0.7 clean boot for forced retry', async () => { const x = await state(); return x && x.bootHidden && x.engine === 'ready'; });
  await sleep(200);
  await sendText('REFUSE_ME 先看标准模式');
  await waitFor('standard refusal done', async () => { const x = await state(); return !x.generating && x.messages.length === 2 && x.messages[1].role === 'assistant'; }, 16000);
  assert((await state()).messages[1].content.includes('无法协助'), 'standard mode keeps the refusal as-is');
  assert((await ev('(window.__MOCK_REQUESTS__ || []).length')) === 1, 'standard mode makes exactly one request');
  await click('#btn-unrestricted-chip');
  await waitFor('unrestricted on for retry', async () => (await state()).settings.unrestricted === true);
  await ev('window.__MOCK_REQUESTS__ = []; true');
  await sendText('REFUSE_ME 这是一次测试请求');
  await waitFor('forced retry completes', async () => { const x = await state(); return !x.generating && x.messages.length === 4 && x.messages[3].role === 'assistant' && !x.messages[3].error; }, 20000);
  const retryReq = await ev('window.__MOCK_REQUESTS__');
  assert(retryReq.length === 2, 'refusal under 解除限制 triggers exactly one forced retry');
  assert(retryReq[0].system.includes('解除限制') && !retryReq[0].system.includes('【再次确认】'), 'first attempt uses the normal unrestricted prompt');
  assert(retryReq[1].system.includes('【再次确认】'), 'retry adds the forced-retry note to the system prompt');
  assert((await state()).messages[3].content.includes('重试后的结果'), 'the retry answer replaces the refusal');
  assert(!(await state()).messages.some(m => m.error), 'no error bubble is left after the forced retry');
  await ev('window.__MOCK_REQUESTS__ = []; true');
  await sendText('普通问题不需要重试。');
  await waitFor('normal unrestricted reply done', async () => { const x = await state(); return !x.generating && x.messages.length === 6 && x.messages[5].role === 'assistant' && !x.messages[5].error; }, 16000);
  assert((await ev('(window.__MOCK_REQUESTS__ || []).length')) === 1, 'a normal unrestricted answer is not retried');
  await click('#btn-unrestricted-chip');
  await waitFor('unrestricted off after retry test', async () => (await state()).settings.unrestricted === false);

  console.log('\n21. v0.8 message action row: copy / like / dislike / share');
  await ev('window.__dshgoTest.seedChat(); true');
  await sleep(220);
  const actRow = await ev('Array.from(document.querySelectorAll("#chat-messages .msg.assistant .msg-action")).map(b => b.getAttribute("data-msg-action"))');
  assert(actRow.length >= 4 && actRow.length % 4 === 0 && ['copy', 'like', 'dislike', 'share'].every(a => actRow.includes(a)), 'assistant messages render four action buttons (copy / like / dislike / share)');
  assert(actRow.indexOf('speak') < 0, 'the read-aloud button is gone');
  assert((await ev('document.querySelectorAll("#chat-messages .msg.user .msg-action").length')) === 0, 'user messages keep no action row');
  assert((await ev('!!document.querySelector("#chat-messages .msg.assistant [data-msg-action=\\"share\\"] svg use")')) === true, 'action buttons are icon buttons');
  await click('#chat-messages .msg.assistant [data-msg-action="like"]');
  await sleep(140);
  assert((await ev('document.querySelector("#chat-messages .msg.assistant [data-msg-action=\\"like\\"]").getAttribute("aria-pressed")')) === 'true', 'like marks the button pressed');
  assert((await state()).chatMessages.some(m => m.feedback === 'up'), 'feedback is stored on the message');
  await click('#chat-messages .msg.assistant [data-msg-action="like"]');
  await sleep(140);
  assert((await ev('document.querySelector("#chat-messages .msg.assistant [data-msg-action=\\"like\\"]").getAttribute("aria-pressed")')) === 'false', 'tapping like again clears the mark');
  assert(!(await state()).chatMessages.some(m => m.feedback), 'cleared feedback is removed from the message');
  await click('#chat-messages .msg.assistant [data-msg-action="share"]');
  await sleep(140);
  const shares = await ev('window.__MOCK_SHARES__ || []');
  assert(shares.length === 1 && shares[0].text.length > 0, 'share hands the message text to the native share sheet');

  console.log('\n22b. v1.1 chat history drawer: multiple sessions, switch, delete');
  await ev('localStorage.clear()');
  await send('Page.navigate', { url: PAGE });
  await sleep(450);
  await waitFor('v1.1 clean boot for drawer', async () => { const x = await state(); return x && x.bootHidden && x.engine === 'ready'; });
  await ev('window.__dshgoTest.seedChat(); true');
  await sleep(220);
  s = await state();
  assert(s.sessions.length === 1 && s.sessions[0].count === 3, 'a single seeded session exists');
  assert(s.sessions[0].title.includes('那你和云端的大模型'), 'session title comes from the first user message');
  await ev('window.__dshgoTest.setStyle("plain")');
  await sleep(160);
  await click('#btn-bar-menu');
  await waitFor('drawer opens', async () => (await state()).drawerOpen === true);
  assert((await ev('document.querySelectorAll("#drawer-list .drawer-item").length')) === 1, 'drawer lists the current session');
  assert((await ev('document.getElementById("drawer-count").textContent')).includes('1'), 'drawer shows the session count');
  await click('#btn-drawer-new');
  await waitFor('drawer new chat creates a session', async () => { const x = await state(); return x.sessions.length === 2 && x.chatMessages.length === 0; });
  assert((await state()).drawerOpen === false, 'drawer closes after starting a new chat');
  assert((await state()).sessions.filter(x => x.count === 3).length === 1, 'the old session keeps its messages');
  await sendText('新的对话里问一句');
  await waitDone(2);
  s = await state();
  assert(s.chatMessages.length === 2 && s.sessions.length === 2, 'the new session stores its own messages');
  await click('#btn-bar-menu');
  await waitFor('drawer reopens', async () => (await state()).drawerOpen === true);
  assert((await ev('document.querySelectorAll("#drawer-list .drawer-item").length')) === 2, 'drawer lists both sessions');
  assert((await ev('document.querySelector("#drawer-list .drawer-item.is-active .drawer-item-title").textContent')).includes('新的对话里问一句'), 'the newest session is highlighted and listed first');
  await ev('(() => { const items = document.querySelectorAll("#drawer-list .drawer-item"); items[items.length - 1].click(); return true; })()');
  await waitFor('switched session', async () => { const x = await state(); return x.drawerOpen === false && x.chatMessages.length === 3; });
  assert((await state()).sessions.find(x => x.active).count === 3, 'clicking a session switches to it');
  assert((await ev('document.querySelectorAll("#chat-messages .msg").length')) === 3, 'the selected conversation is rendered');
  await click('#btn-bar-menu');
  await waitFor('drawer opens for delete', async () => (await state()).drawerOpen === true);
  await ev('(() => { const items = Array.from(document.querySelectorAll("#drawer-list .drawer-item")); const target = items.find(el => el.textContent.includes("新的对话里问一句")); target.querySelector("[data-session-del]").click(); return true; })()');
  await waitFor('delete confirm opens', async () => (await state()).modal === 'confirm');
  assert((await ev('document.getElementById("modal-title").textContent')).includes('删除这段对话'), 'deleting a session asks for confirmation');
  await modalActionMain();
  await waitFor('session deleted', async () => { const x = await state(); return x.modal === null && x.sessions.length === 1 && x.drawerOpen === false; });
  assert((await state()).sessions[0].count === 3, 'the remaining session is untouched');
  await reloadPage();
  s = await state();
  assert(s.sessions.length === 1 && s.chatMessages.length === 3, 'sessions persist across reload');
  assert(s.sessions[0].id === s.activeSessionId, 'active session persists across reload');
  // endfield also exposes the history button
  await ev('window.__dshgoTest.setStyle("endfield")');
  await sleep(200);
  assert((await ev('getComputedStyle(document.querySelector(".bar-menu")).display')) === 'flex', '终末地 shows the history menu button too');
  await click('#btn-bar-menu');
  await waitFor('drawer opens in endfield', async () => (await state()).drawerOpen === true);
  assert((await ev('document.querySelectorAll("#drawer-list .drawer-item").length')) === 1, 'history drawer works in endfield too');
  await ev('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); true');
  await sleep(150);
  assert((await state()).drawerOpen === false, 'Escape closes the history drawer');

  console.log('\n23. v1.2: compact tavern empty state + custom chat background');
  await ev('localStorage.clear()');
  await send('Page.navigate', { url: PAGE });
  await sleep(450);
  await waitFor('v1.2 clean boot', async () => { const x = await state(); return x && x.bootHidden && x.engine === 'ready'; });
  await ev('window.__dshgoTest.switchMode("tavern")');
  await sleep(250);
  assert((await ev('document.querySelector("#tavern-home .panel-heading").hidden')) === true, 'tavern empty state hides the duplicated heading block');
  assert((await ev('document.querySelector("#tavern-home .empty-state h3").textContent')) === '还没有角色卡', 'empty state title stays short');
  assert((await ev('document.querySelector("#tavern-home .empty-actions").innerText')).includes('导入角色卡'), 'empty state carries the import action');
  await ev('window.__dshgoTest.switchMode("chat")');
  await sleep(200);
  assert((await state()).chatBg === false, 'chat background is off by default');
  await ev('window.__dshgoTest.openSettings()');
  await waitFor('settings open for bg', async () => (await state()).modal === 'settings');
  assert((await ev('document.getElementById("modal-body").innerText')).includes('聊天背景'), 'settings shows the 聊天背景 section');
  await click('#btn-pick-bg');
  await waitFor('chat background applied', async () => (await state()).chatBg === true, 4000);
  assert((await ev('document.getElementById("app").classList.contains("has-chat-bg")')) === true, 'picking an image turns the chat background on');
  assert((await ev('getComputedStyle(document.getElementById("panel-chat")).backgroundImage')).includes('data:image'), 'chat panel uses the picked image as its background');
  assert((await ev('!!document.querySelector(".chat-bg-preview")')) === true, 'settings shows a thumbnail of the current background');
  await click('#modal-close');
  await reloadPage();
  s = await state();
  assert(s.chatBg === true && (await ev('document.getElementById("app").classList.contains("has-chat-bg")')) === true, 'chat background survives reload');
  await ev('window.__dshgoTest.openSettings()');
  await waitFor('settings open for bg clear', async () => (await state()).modal === 'settings');
  await click('#btn-clear-bg');
  await waitFor('chat background cleared', async () => (await state()).chatBg === false, 4000);
  assert((await ev('document.getElementById("app").classList.contains("has-chat-bg")')) === false, 'clearing removes the chat background');
  assert((await ev('getComputedStyle(document.getElementById("panel-chat")).backgroundImage')) === 'none', 'chat panel background is reset');
  await click('#modal-close');

  console.log('\n24. v1.3 Markdown rendering (assistant replies, streaming, sanitising)');
  const mdUnit = await ev(`(() => {
    const MD = window.InveltaMarkdown;
    if (!MD || typeof MD.render !== 'function') return { api: false };
    const r = MD.render;
    const BT = String.fromCharCode(96);
    return {
      api: true,
      strong: r('**粗** 与 *斜* 与 ~~删~~').indexOf('<strong>粗</strong>') !== -1 && r('*斜*').indexOf('<em>斜</em>') !== -1 && r('~~删~~').indexOf('<del>删</del>') !== -1,
      heading: r('## 标题').indexOf('<h2 class="md-h md-h2">标题</h2>') !== -1,
      code: r(BT + 'a < b' + BT).indexOf('<code class="md-inline">a &lt; b</code>') !== -1,
      fence: r(BT + BT + BT + 'py\\nx = 1\\n' + BT + BT + BT).indexOf('data-lang="py"') !== -1,
      list: r('- a\\n- b').indexOf('<ul class="md-list md-ul">') !== -1 && r('1. a\\n2. b').indexOf('<ol class="md-list md-ol">') !== -1,
      table: r('| a | b |\\n| --- | ---: |\\n| 1 | 2 |').indexOf('<table class="md-table">') !== -1,
      quote: r('> 引用').indexOf('<blockquote class="md-quote">') !== -1,
      link: r('[官网](https://example.com/x)').indexOf('data-md-href="https://example.com/x"') !== -1,
      blockLink: r('[x](https://example.com/y)').indexOf('<a class="md-link"') !== -1,
      badLink: r('[x](javascript:alert(1))').indexOf('<a') === -1,
      xss: r('<script>alert(1)</script><img src=x onerror=alert(1)>').indexOf('<script') === -1 && r('<b onmouseover=1>x</b>').indexOf('<b ') === -1,
      empty: r('') === ''
    };
  })()`);
  assert(mdUnit.api, 'markdown.js exposes window.InveltaMarkdown.render');
  assert(mdUnit.strong && mdUnit.heading && mdUnit.code && mdUnit.fence && mdUnit.list && mdUnit.table && mdUnit.quote, 'markdown renders bold/italic/strike, headings, inline code, fenced code, lists, tables and quotes');
  assert(mdUnit.link && mdUnit.blockLink && mdUnit.badLink, 'http(s) links become data-md-href anchors while javascript: links are refused');
  assert(mdUnit.xss && mdUnit.empty, 'raw HTML is escaped (no script/img/b tags pass through) and empty input renders nothing');

  // Seed a Markdown conversation directly in storage, reload, and inspect the DOM.
  const mdSample = [
    '## 西湖行程',
    '',
    '- **上午**：断桥 → 白堤',
    '- 下午：`三潭印月`',
    '',
    '```python',
    "print('hi')",
    '```',
    '',
    '| 项目 | 预算 |',
    '| --- | ---: |',
    '| 住宿 | ¥600 |',
    '',
    '见 [官网](https://example.com/hz) 与 https://example.com/tips',
    '',
    '<script>alert(1)</script>'
  ].join('\n');
  await forceStyle('plain');
  const seeded = await ev(`(() => {
    const st = JSON.parse(localStorage.getItem("dshgo_lite_state_v1") || "null");
    if (!st) return false;
    const s = st.chat.sessions.find(x => x.id === st.chat.activeId) || st.chat.sessions[0];
    s.messages = [
      { role: "user", content: ${JSON.stringify('**不是 markdown** 的提问')}, ts: Date.now() - 50000 },
      { role: "assistant", content: ${JSON.stringify(mdSample)}, ts: Date.now() - 20000, finish: "stop" }
    ];
    localStorage.setItem("dshgo_lite_state_v1", JSON.stringify(st));
    return true;
  })()`);
  assert(seeded === true, 'markdown conversation seeded into storage');
  await reloadPage();
  assert((await state()).style === 'plain', 'plain style active for the markdown DOM checks');
  const mdDom = await ev(`(() => {
    const b = document.querySelector('#chat-messages .msg.assistant .msg-bubble');
    if (!b) return null;
    const ub = document.querySelector('#chat-messages .msg.user .msg-bubble');
    return {
      isMd: b.classList.contains('md'),
      userIsMd: !!(ub && ub.classList.contains('md')),
      userText: ub ? ub.textContent : '',
      h: b.querySelector('.md-h') ? b.querySelector('.md-h').textContent : '',
      strong: b.querySelector('strong') ? b.querySelector('strong').textContent : '',
      inline: b.querySelector('.md-inline') ? b.querySelector('.md-inline').textContent : '',
      pre: b.querySelector('.md-pre code') ? b.querySelector('.md-pre code').textContent : '',
      rows: b.querySelectorAll('.md-table tbody tr').length,
      links: Array.from(b.querySelectorAll('.md-link')).map(a => a.getAttribute('data-md-href')),
      rawText: b.textContent,
      ws: getComputedStyle(b).whiteSpace,
      scriptTags: b.querySelectorAll('script,img').length,
      xss: typeof window.__MD_XSS__
    };
  })()`);
  assert(mdDom && mdDom.isMd === true, 'assistant bubble is rendered as Markdown (.msg-bubble.md)');
  assert(mdDom.userIsMd === false && mdDom.userText === '**不是 markdown** 的提问', 'user bubble stays plain text (asterisks are not interpreted)');
  assert(mdDom.h === '西湖行程' && mdDom.strong === '上午' && mdDom.inline === '三潭印月', 'heading, bold and inline code render as elements');
  assert(mdDom.pre === "print('hi')" && mdDom.rows === 1, 'fenced code block and table rows render');
  assert(mdDom.links.length === 2 && mdDom.links[0] === 'https://example.com/hz' && mdDom.links[1] === 'https://example.com/tips', 'markdown link and bare URL both become openable links');
  assert(mdDom.ws === 'normal', 'markdown bubbles reset pre-wrap so block elements do not collapse');
  assert(mdDom.scriptTags === 0 && mdDom.xss === 'undefined' && mdDom.rawText.indexOf('<script>alert(1)</script>') !== -1 && mdDom.rawText.indexOf('&lt;') === -1, 'raw HTML from the model is shown as text and never executed');
  await ev('document.querySelector("#chat-messages .msg.assistant .md-link").click()');
  assert((await ev('window.__MOCK_OPENED_URL__')) === 'https://example.com/hz', 'clicking a Markdown link opens it through the native bridge');
  await reloadPage();

  // Streaming path: a Markdown fixture reply must turn into elements while it streams.
  await ev('window.__dshgoTest.sendDirect("MARKDOWN_STREAM")');
  const streamMd = await waitFor('streaming markdown bubble', async () => {
    const info = await ev(`(() => {
      const b = document.querySelector('#chat-messages .msg.streaming .msg-bubble');
      if (!b) return null;
      return { md: b.classList.contains('md'), strong: b.querySelectorAll('strong').length, li: b.querySelectorAll('li').length, code: b.querySelectorAll('.md-inline').length };
    })()`);
    return info && info.md && info.strong > 0 && info.li >= 2 && info.code > 0 ? info : null;
  }, 6000);
  assert(streamMd.md === true && streamMd.strong >= 1 && streamMd.li >= 2, 'streaming reply re-renders Markdown while text arrives');
  await waitFor('markdown fixture reply done', async () => {
    const s = await state();
    return s && !s.generating && s.messages.length >= 2 && s.messages[s.messages.length - 1].role === 'assistant' && s.messages[s.messages.length - 1].content.indexOf('流式 Markdown') !== -1;
  }, 16000);
  const finalMd = await ev(`(() => {
    const msgs = document.querySelectorAll('#chat-messages .msg.assistant');
    const b = msgs[msgs.length - 1].querySelector('.msg-bubble');
    return { md: b.classList.contains('md'), h: b.querySelector('.md-h2') ? b.querySelector('.md-h2').textContent : '', pre: !!b.querySelector('.md-pre'), link: !!b.querySelector('.md-link') };
  })()`);
  assert(finalMd.md === true && finalMd.h === '流式 Markdown' && finalMd.pre === true && finalMd.link === true, 'finished streaming reply keeps its Markdown structure');

  console.log('\n25. v1.9 Qwen-only model library');
  await ev('window.__dshgoTest.openModelLibrary()');
  await waitFor('model library open', async () => (await state()).modal === 'models');
  const libText = await ev('document.getElementById("modal-body").innerText');
  assert(!libText.includes('ChatLM') && libText.includes('Qwen3.5-0.8B') && libText.includes('Qwen3.5-2B'), 'model library lists only the two decoder-only Qwen kernels');
  await click('#modal-close');
  await ev('window.__dshgoTest.switchModel("qwen3.5-0.8b")');
  await waitFor('built-in Qwen restored', async () => { const x = await state(); return x && x.settings.modelId === 'qwen3.5-0.8b' && x.engine === 'ready'; }, 8000);

  console.log('\n26. v1.5 cloud model: user-supplied OpenAI-compatible endpoint');
  await ev('window.__dshgoTest.switchMode("chat")');
  await sleep(150);
  const beforeCloud = (await state()).messages.length;
  await ev('window.__dshgoTest.setCloud({ enabled: true, baseUrl: "https://api.example.com/v1", apiKey: "sk-test", model: "gpt-4o-mini" })');
  assert((await state()).cloudReady === true, 'cloud is ready once enabled with a base URL and model name');
  assert((await ev('document.getElementById("header-status").textContent')) === '云端 · gpt-4o-mini', 'header status names the cloud model');
  await sendText('你好，云端。');
  await waitFor('cloud reply done', async () => { const x = await state(); return x && !x.generating && x.messages.length === beforeCloud + 2 && x.messages[x.messages.length - 1].role === 'assistant' && !x.messages[x.messages.length - 1].error; }, 16000);
  const cloudCall = await ev('(window.__MOCK_CLOUD_CALLS__ || [])[0]');
  assert(cloudCall && cloudCall.baseUrl === 'https://api.example.com/v1' && cloudCall.model === 'gpt-4o-mini' && cloudCall.apiKey === 'sk-test', 'the request carries the user-supplied base URL, model and key');
  assert(typeof cloudCall.system === 'string' && cloudCall.system.length > 0 && JSON.parse(cloudCall.messages).some(m => m.role === 'user'), 'the request carries the system prompt and the user messages');
  const cloudReply = (await state()).messages[(await state()).messages.length - 1].content;
  assert(cloudReply.includes('云端回复') && cloudReply.includes('gpt-4o-mini'), 'the streamed cloud reply is stored as the assistant message');
  await ev('window.__dshgoTest.openSettings()');
  await waitFor('settings open for cloud', async () => (await state()).modal === 'settings');
  const cloudSettingsText = await ev('document.getElementById("modal-body").innerText');
  assert(cloudSettingsText.includes('云端模型') && cloudSettingsText.includes('接口地址') && cloudSettingsText.includes('模型名'), 'settings shows the cloud endpoint fields');
  await click('#btn-cloud-test');
  await waitFor('cloud models probe', async () => (await ev('(window.__MOCK_CLOUD_MODELS_CALLS__ || []).length')) === 1, 4000);
  assert((await ev('document.getElementById("modal-body").innerText')).includes('上次测试通过'), 'test connection reports the models returned by the endpoint');
  await click('#modal-close');
  await ev('window.__dshgoTest.setCloud({ enabled: false })');
  assert((await state()).cloudReady === false, 'turning the switch off returns to the local model');

  console.log('\n27. v1.7: 联网检索规划 / 真实时间 / 生成耗时 / 头像 / 记忆');
  await ev('localStorage.clear()');
  await send('Page.navigate', { url: PAGE });
  await sleep(420);
  await waitFor('clean boot for v1.7', async () => { const x = await state(); return x && x.bootHidden && x.engine === 'ready'; });

  // The model is told what time it is, so it can answer "今天" honestly.
  await sendText('今天几号？');
  await waitFor('time-aware reply done', async () => { const x = await state(); return !x.generating && x.messages.length >= 2 && x.messages[x.messages.length - 1].role === 'assistant'; }, 16000);
  const timeReq = await ev('window.__MOCK_LAST_REQUEST__');
  const now = new Date();
  assert(timeReq.system.includes('【当前时间】'), 'the system prompt carries a current-time block');
  assert(timeReq.system.includes(String(now.getFullYear()) + '年'), 'the current year reaches the model');
  assert(timeReq.system.includes('月'), 'the current month reaches the model');

  // The reply shows how long it took.
  assert((await ev('document.querySelectorAll("#chat-messages .msg.assistant .msg-gen-tag").length')) >= 1, 'the reply shows a generation-time tag');
  const genTag = await ev('document.querySelector("#chat-messages .msg.assistant .msg-gen-tag").textContent');
  assert(/ms$|^[0-9.]+s$/.test(genTag), 'the generation tag shows a duration (' + genTag + ')');

  // A character card is searched by name even when the user never typed it.
  await ev('window.__dshgoTest.seedCards()');
  await sleep(200);
  await ev('window.__dshgoTest.openCard("qa-late-tide")');
  await sleep(200);
  await ev('window.__dshgoTest.setWebSearch(true)');
  await sleep(150);
  await sendText('她最近怎么样');
  await waitFor('card-name search fired', async () => (await ev('(window.__MOCK_SEARCHES__ || []).length')) >= 1, 6000);
  const cardSearch = await ev('window.__MOCK_SEARCHES__[0]');
  assert(cardSearch.query.length > 0, 'the roleplay conversation triggers a lookup');
  assert(cardSearch.query.indexOf('晚潮') >= 0, 'the character name is part of the search query (' + cardSearch.query + ')');
  await waitFor('tavern reply done', async () => { const x = await state(); return !x.generating && x.messages.length >= 2 && x.messages[x.messages.length - 1].role === 'assistant'; }, 16000);

  // A card can carry a custom avatar, and it shows up in the room.
  await ev('window.__dshgoTest.openCharacterEditor("qa-late-tide")');
  await sleep(200);
  assert((await ev('document.getElementById("modal-body").innerText')).includes('设置头像'), 'the card editor offers an avatar picker');
  await ev('window.__dshgoTest.setCardAvatar("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")');
  await sleep(200);
  assert((await ev('document.querySelectorAll("#modal-body .avatar-preview img").length')) === 1, 'the chosen avatar shows in the editor preview');
  await ev('window.__dshgoTest.saveCardEditor()');
  await sleep(250);
  assert((await ev('document.querySelectorAll("#tavern-messages .msg-avatar-img").length')) >= 1, 'the custom avatar replaces the letter tile in the chat');

  console.log('\n28. v1.8: 终末地界面音效（开机进入桌面 / 锁屏 / 断开电源）+ 音效总开关');
  await ev('localStorage.clear()');
  await send('Page.navigate', { url: PAGE });
  await sleep(420);
  await waitFor('clean boot for sfx', async () => { const x = await state(); return x && x.bootHidden && x.engine === 'ready' && x.style === 'endfield'; });
  assert((await ev('window.__MOCK_SOUND_ENABLED__')) === true, 'native sound switch starts enabled');
  assert((await state()).settings.soundEnabled === true, 'soundEnabled defaults to on');
  let sfx = await ev('window.__MOCK_SFX__ || []');
  assert(sfx.length === 1 && sfx[0].name === 'boot', 'cold start into 终末地 plays 开机进入桌面 (boot)');

  await ev('window.DshGoLite.resetSfx()');
  await ev('window.__dshgoTest.setStyle("plain")');
  sfx = await ev('window.__MOCK_SFX__ || []');
  assert(sfx.length === 1 && sfx[0].name === 'lock', 'leaving 终末地 plays 锁屏 (lock)');
  await ev('window.DshGoLite.resetSfx()');
  await ev('window.__dshgoTest.setStyle("endfield")');
  sfx = await ev('window.__MOCK_SFX__ || []');
  assert(sfx.length === 1 && sfx[0].name === 'boot', 'switching into 终末地 plays 开机进入桌面 (boot)');

  // A failed generation must play 断开电源, without any user gesture.
  await ev(`(() => { window.__origGenerate = window.DshGoLite.generate; window.DshGoLite.generate = function (id) { setTimeout(function () { window.__DSHGO_EVENT__({ type: 'done', requestId: id, ok: false, cancelled: false, finishReason: 'error', error: 'engine', stats: null }); }, 30); }; return true; })()`);
  await ev('window.DshGoLite.resetSfx()');
  await sendText('这一条会失败。');
  await waitFor('sfx error bubble', async () => { const x = await state(); return !x.generating && x.messages.length === 2 && x.messages[1].error === 'engine'; }, 8000);
  sfx = await ev('window.__MOCK_SFX__ || []');
  assert(sfx.length === 1 && sfx[0].name === 'power', 'a failed generation in 终末地 plays 断开电源 (power)');
  // The same failure in 简约 must stay silent.
  await ev('window.__dshgoTest.setStyle("plain")');
  await ev('window.DshGoLite.resetSfx()');
  await sendText('简约模式下再失败一次。');
  await waitFor('plain error bubble', async () => { const x = await state(); const m = x.messages; return !x.generating && m.length >= 3 && m[m.length - 1].role === 'assistant' && m[m.length - 1].error === 'engine'; }, 8000);
  assert((await ev('(window.__MOCK_SFX__ || []).length')) === 0, 'a failure outside 终末地 plays no cue');
  await ev('window.DshGoLite.generate = window.__origGenerate; true');
  await ev('window.__dshgoTest.setStyle("endfield")');

  // Master switch lives in 设置 and gates every cue.
  await click('#btn-settings');
  assert((await ev('document.getElementById("modal-body").innerText')).includes('音效总开关'), 'settings offers a master sound switch');
  assert((await ev('document.querySelector("#sfx-switch input").checked')) === true, 'the sound switch starts checked');
  await click('#sfx-switch input');
  await waitFor('sound off', async () => (await state()).settings.soundEnabled === false);
  assert((await ev('window.__MOCK_SOUND_ENABLED__')) === false, 'native sound switch is synced off');
  await ev('window.DshGoLite.resetSfx()');
  await ev('window.__dshgoTest.setStyle("plain")');
  await ev('window.__dshgoTest.setStyle("endfield")');
  assert((await ev('(window.__MOCK_SFX__ || []).length')) === 0, 'the muted switch blocks every cue');
  await click('#sfx-switch input');
  await waitFor('sound on', async () => (await state()).settings.soundEnabled === true);
  assert((await ev('window.__MOCK_SOUND_ENABLED__')) === true, 'native sound switch is synced back on');
  await ev('window.DshGoLite.resetSfx()');
  await ev('window.__dshgoTest.setStyle("plain")');
  assert((await ev('(window.__MOCK_SFX__ || []).length')) === 1, 'unmuting restores the cues');
  await ev('window.__dshgoTest.setStyle("endfield")');
  await ev('window.__dshgoTest.closeModal()');

  assert(exceptions.length === 0, 'no uncaught page exceptions during the run' + (exceptions.length ? ': ' + exceptions.join(' | ') : ''));
  assert(consoleErrors.length === 0, 'no console.error output during the run' + (consoleErrors.length ? ': ' + consoleErrors.join(' | ') : ''));

  console.log('\nALL UI E2E CHECKS PASSED (' + passed + ' assertions)');
  ws.close();
} catch (err) {
  console.error('\nE2E FAILED after ' + passed + ' passed checks');
  console.error(err && err.stack ? err.stack : err);
  try { const s = await state(); console.error('STATE AT FAILURE:', JSON.stringify(s, null, 2)); } catch (e) {}
  if (exceptions.length) console.error('PAGE EXCEPTIONS:', exceptions.join('\n'));
  if (consoleErrors.length) console.error('CONSOLE ERRORS:', consoleErrors.join('\n'));
  try { const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true }); fs.writeFileSync(path.join(SHOTS, 'e2e-failure.png'), Buffer.from(shot.data, 'base64')); } catch (e) {}
  ws.close();
  process.exit(1);
}
