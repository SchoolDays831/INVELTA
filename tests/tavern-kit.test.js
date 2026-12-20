/* Node test for prompt budgeting, card normalization and PNG/JSON card decoding. */
"use strict";
const path = require("path");
const zlib = require("zlib");
global.window = {};
require(path.join(__dirname, "..", "app", "src", "main", "assets", "ui", "tavern.js"));
const TK = global.window.TavernKit;

let passed = 0;
function check(cond, label) {
  if (!cond) throw new Error("FAILED: " + label);
  passed++;
  console.log("  [OK] " + label);
}

// ---------- normalization ----------
const flat = TK.normalizeCard({ name: "  测试角色  ", description: "  a\r\nb  ", first_mes: "你好 {{user}}，我是{{char}}。", tagline: "x".repeat(200), personality: "p".repeat(900) }, null, () => "fixed-id");
check(flat && flat.id === "fixed-id", "normalizeCard uses id factory when raw has no id");
check(flat.name === "测试角色", "name is trimmed");
check(flat.description === "a\nb", "CRLF is normalised");
check(flat.tagline.length === 80 && flat.personality.length === 600, "field limits are applied");
check(flat.first_mes === "你好 {{user}}，我是{{char}}。", "macros remain intact in stored card");
check(TK.applyMacros(flat.first_mes, flat, "旅人") === "你好 旅人，我是测试角色。", "applyMacros replaces user and char");
const v2 = TK.normalizeCard({ spec: "chara_card_v2", data: { name: "V2", description: "desc", first_mes: "hi", alternate_greetings: ["alt"] } }, null, () => "v2");
check(v2.name === "V2" && v2.description === "desc" && v2.first_mes === "hi", "SillyTavern V2 data wrapper is read");
const alt = TK.normalizeCard({ data: { name: "Alt", alternate_greetings: ["第一句开场"] } }, null, () => "a");
check(alt.first_mes === "第一句开场", "fallback to alternate_greetings when first_mes is empty");
check(TK.normalizeCard({ name: "NoDesc" }, "keep-me", () => "new").id === "keep-me", "existingId is preserved");
check(TK.normalizeCard(null) === null, "null input -> null");

// ---------- chat prompt ----------
const longHistory = [];
for (let i = 0; i < 30; i++) {
  longHistory.push({ role: "user", content: "用户的长消息 " + i + " " + "字".repeat(180) });
  longHistory.push({ role: "assistant", content: "助手的回答 " + i + " " + "答".repeat(180) });
}
longHistory.push({ role: "user", content: "最后一个问题：" + "问".repeat(500) });
longHistory.push({ role: "assistant", content: "", error: "engine" });
longHistory.push({ role: "assistant", content: "streaming placeholder", streaming: true });

for (const ctx of [1024, 2048]) {
  const req = TK.buildChatRequest({ messages: longHistory, context: ctx, unrestricted: false, attempt: 0 });
  check(req.messages.length > 1, `chat ${ctx}: recent history is kept`);
  check(req.messages[req.messages.length - 1].role === "user", `chat ${ctx}: newest user message is last`);
  check(req.messages.some(m => m.content.includes("最后一个问题")), `chat ${ctx}: newest user message is included`);
  check(!req.messages.some(m => m.streaming || m.error), `chat ${ctx}: error and streaming placeholders are excluded`);
  const chars = req.messages.reduce((n, m) => n + m.content.length, 0);
  check(chars <= (ctx === 1024 ? 620 : 1350) + 5, `chat ${ctx}: history char budget is respected (${chars})`);
  check(req.maxTokens === (ctx === 1024 ? 320 : 640), `chat ${ctx}: maxTokens is ${ctx === 1024 ? 320 : 640}`);
  const compact = TK.buildChatRequest({ messages: longHistory, context: ctx, unrestricted: false, attempt: 1 });
  check(compact.messages.reduce((n, m) => n + m.content.length, 0) <= chars, `chat ${ctx}: context retry uses a smaller history budget`);
  check(compact.maxTokens <= req.maxTokens, `chat ${ctx}: context retry does not increase maxTokens`);
}
const unrestrictedMsg = TK.buildChatRequest({ messages: [{ role: "user", content: "hi" }], context: 2048, unrestricted: true }).system;
check(unrestrictedMsg.includes("直接") && unrestrictedMsg.length < 300, "chat unrestricted system prompt is applied");
check(TK.buildChatRequest({ messages: [{ role: "user", content: "x".repeat(4000) }], context: 1024 }).messages[0].content.length <= 630, "single overlong message is truncated to fit the budget");

// ---------- v0.7: web search context + forced unrestricted retry ----------
const webResults = [
  { title: "厦门天气预报", snippet: "明天多云转晴，18 到 26 度。", url: "https://example.com/a" },
  { title: "第二条结果", snippet: "带编号说明的摘要。", url: "https://example.com/b" }
];
const webChat = TK.buildChatRequest({ messages: [{ role: "user", content: "厦门明天天气" }], context: 2048, webResults });
check(webChat.system.includes("【联网检索】") && webChat.system.includes("[1] 厦门天气预报：明天多云转晴"), "chat web block lists numbered snippets");
check(webChat.system.includes("本地 Qwen") && !webChat.system.includes("解除限制"), "standard chat prompt stays alongside the web block");
check(!webChat.messages.some(m => m.content.includes("联网检索")), "web block is not inserted into chat history");
const wb1024 = TK.buildWebBlock(webResults, 260);
check(wb1024.length > 0 && wb1024.length <= 260, "1024 web block is capped at 260 chars (" + wb1024.length + ")");
const web1024 = TK.buildChatRequest({ messages: [{ role: "user", content: "x".repeat(1000) }], context: 1024, webResults });
check(web1024.system.length <= 420, "1024 chat web prompt stays bounded (" + web1024.system.length + ")");
check(web1024.messages.reduce((n, m) => n + m.content.length, 0) <= 620 - wb1024.length + 5, "1024 web request shrinks the history budget");
check(TK.buildWebBlock([], 500) === "" && TK.buildWebBlock(null, 500) === "", "buildWebBlock returns empty for no results");
check(TK.buildWebBlock([{ title: "T", snippet: "s".repeat(400) }], 120).length <= 120, "buildWebBlock respects the char budget");
check(TK.buildChatRequest({ messages: [{ role: "user", content: "hi" }], context: 2048 }).system === TK.buildChatRequest({ messages: [{ role: "user", content: "hi" }], context: 2048, webResults: [] }).system, "empty web results leave the prompt untouched");
const forcedChat = TK.buildChatRequest({ messages: [{ role: "user", content: "hi" }], context: 2048, unrestricted: true, forced: true }).system;
check(forcedChat.includes("【再次确认】") && !unrestrictedMsg.includes("【再次确认】"), "forced retry note appears only on the retry");
check(TK.buildChatRequest({ messages: [{ role: "user", content: "hi" }], context: 2048, forced: true }).system === TK.buildChatRequest({ messages: [{ role: "user", content: "hi" }], context: 2048 }).system, "forced note is not added in standard mode");

// ---------- tavern prompt ----------
const card = TK.normalizeCard({
  name: "晚潮", description: "D".repeat(1800), personality: "P".repeat(600), scenario: "S".repeat(500),
  mes_example: "<START>\n{{user}}: 你好\n{{char}}: 嗯。", system_prompt: "SYS".repeat(200),
  post_history_instructions: "POST".repeat(80), first_mes: "开场 {{user}}"
}, null, () => "tavern-card");
const tavernMsgs = [{ role: "assistant", content: "开场 旅人" }, { role: "user", content: "今天有什么书？" }];
const tavern1024 = TK.buildTavernRequest({ card, messages: tavernMsgs, userName: "旅人", context: 1024, unrestricted: false, attempt: 0 });
check(tavern1024.system.length <= 520, "tavern 1024: system stays within budget (" + tavern1024.system.length + ")");
check(tavern1024.system.includes("晚潮") && tavern1024.system.includes("角色设定"), "tavern system includes name and description");
check(!tavern1024.system.includes("后置指令") && !tavern1024.system.includes("POSTPOST"), "post_history_instructions are excluded in standard mode");
check(tavern1024.messages.some(m => m.content.includes("今天有什么书")), "tavern history includes latest user turn");
check(tavern1024.system.includes("对话规则"), "tavern rules are retained after fitting");
const tavernU = TK.buildTavernRequest({ card, messages: tavernMsgs, userName: "旅人", context: 2048, unrestricted: true, attempt: 0 });
check(tavernU.system.includes("【解除限制】"), "tavern unrestricted prefix is present");
check(tavernU.system.includes("后置指令") && tavernU.system.includes("POSTPOST"), "post_history_instructions are included when unrestricted");
check(tavernU.system.length <= 1120, "tavern 2048 unrestricted: system respects budget (" + tavernU.system.length + ")");
const tavernAttempt = TK.buildTavernRequest({ card, messages: tavernMsgs, userName: "旅人", context: 1024, unrestricted: false, attempt: 1 });
check(tavernAttempt.system.length <= tavern1024.system.length, "tavern context retry shrinks the persona prompt");
check(!tavernU.system.includes("{{user}}") && !tavernU.system.includes("{{char}}"), "macros in card fields are resolved");
const tavernWeb = TK.buildTavernRequest({ card, messages: tavernMsgs, userName: "旅人", context: 2048, webResults });
check(tavernWeb.system.includes("【联网检索】") && tavernWeb.system.includes("[1] 厦门天气预报"), "tavern web block is appended after the persona prompt");
check(tavernWeb.system.length <= 1120 + 5, "tavern 2048 web prompt respects the persona budget (" + tavernWeb.system.length + ")");
check(!tavernWeb.system.includes("POSTPOST"), "post_history stays off in standard mode even with web results");
const tavernWeb1024 = TK.buildTavernRequest({ card, messages: tavernMsgs, userName: "旅人", context: 1024, webResults });
check(tavernWeb1024.system.length <= 520 + 5, "tavern 1024 web prompt respects the persona budget (" + tavernWeb1024.system.length + ")");

const fit = TK.fitMessages([{ role: "assistant", content: "greet" }, { role: "user", content: "x".repeat(500) }], 120);
check(fit.length === 1 && fit[0].content.length <= 108 && fit[0].content.endsWith("…"), "fitMessages truncates newest long input and drops older turns");
check(TK.fitMessages([{ role: "user", content: "a" }, { role: "assistant", content: "" }, { role: "user", content: "b" }], 100).length === 2, "fitMessages skips empty messages");

// ---------- PNG cards ----------
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4); // parser does not verify CRC
  return Buffer.concat([len, t, data, crc]);
}
const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const cardObj = { spec: "chara_card_v2", data: { name: "PNG 角色", description: "来自 PNG 的设定", first_mes: "Hello", personality: "温柔" } };
const b64 = Buffer.from(JSON.stringify(cardObj), "utf8").toString("base64");
function pngRaw(extraChunks) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([PNG_SIG, chunk("IHDR", ihdr)].concat(extraChunks).concat([chunk("IEND", Buffer.alloc(0))]));
}
function pngWithTextChunk(data) {
  return pngRaw([chunk("tEXt", data)]);
}
(async () => {
  const textChunk = Buffer.concat([Buffer.from("chara\0", "latin1"), Buffer.from(b64, "latin1")]);
  const parsed = await TK.parsePngCard(pngWithTextChunk(textChunk));
  check(parsed.data.name === "PNG 角色" && parsed.spec === "chara_card_v2", "PNG tEXt chara base64 JSON is decoded");
  const normalizedPng = TK.normalizeCard(parsed, null, () => "png-id");
  check(normalizedPng.name === "PNG 角色" && normalizedPng.personality === "温柔", "decoded PNG card normalises like a JSON card");

  // uncompressed iTXt
  const iTxt = Buffer.concat([Buffer.from("chara\0", "latin1"), Buffer.from([0, 0]), Buffer.from("\0\0", "latin1"), Buffer.from(b64, "latin1")]);
  const parsedITxt = await TK.parsePngCard(pngRaw([chunk("iTXt", iTxt)]));
  check(parsedITxt.data.name === "PNG 角色", "PNG iTXt (uncompressed) chara is decoded");

  // compressed zTXt
  const zTxt = Buffer.concat([Buffer.from("chara\0", "latin1"), Buffer.from([0]), zlib.deflateSync(Buffer.from(b64, "ascii"))]);
  const parsedZTxt = await TK.parsePngCard(pngRaw([chunk("zTXt", zTxt)]));
  check(parsedZTxt.data.name === "PNG 角色", "PNG zTXt compressed chara is decoded");

  // ccv3 preferred over chara
  const ccv3 = Buffer.from(JSON.stringify({ spec: "chara_card_v3", data: { name: "V3 优先" } }), "utf8").toString("base64");
  const both = Buffer.concat([PNG_SIG, chunk("tEXt", textChunk), chunk("tEXt", Buffer.concat([Buffer.from("ccv3\0", "latin1"), Buffer.from(ccv3, "latin1")])), chunk("IEND", Buffer.alloc(0))]);
  const parsedBoth = await TK.parsePngCard(both);
  check(parsedBoth.data.name === "V3 优先", "ccv3 is preferred when both chara and ccv3 exist");

  let threw = false;
  try { await TK.parsePngCard(pngWithTextChunk(Buffer.from("not a card", "latin1"))); } catch (e) { threw = /chara|ccv3/.test(e.message); }
  check(threw, "PNG without chara data raises a helpful error");
  let threwJpeg = false;
  try { await TK.parsePngCard(Buffer.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70])); } catch (e) { threwJpeg = /PNG/.test(e.message); }
  check(threwJpeg, "non-PNG input is rejected");

  // v0.5: Qwen3.5-2B-magic-RP narration style hint (only when rpStyle is requested)
  const rpReq = TK.buildTavernRequest({ messages: [{ role: "user", content: "你好" }], card: { name: "旅人", description: "海岬旅店的老板" }, userName: "你", context: 2048, rpStyle: true });
  check(rpReq.system.includes("第三人称") && rpReq.system.includes("「」"), "rpStyle adds third-person narration + quoted first-person lines");
  const stdReq = TK.buildTavernRequest({ messages: [{ role: "user", content: "你好" }], card: { name: "旅人", description: "海岬旅店的老板" }, userName: "你", context: 2048 });
  check(!stdReq.system.includes("第三人称"), "default tavern prompt stays unchanged without rpStyle");
  check(rpReq.system.includes("海岬旅店的老板") && rpReq.messages.length === 1, "rpStyle keeps card fields and history intact");

  // v1.0: search query cleanup (Tavily takes the whole natural-language question)
  check(TK.buildSearchQuery("明天泰州的天气怎么样？") === "明天泰州的天气怎么样", "search query keeps the whole question and drops trailing punctuation");
  check(TK.buildSearchQuery("请问 帮我查一下 明天泰州的天气") === "明天泰州的天气", "leading filler phrases are stripped from the search query");
  check(TK.buildSearchQuery("  帮我  搜一下  鲁迅的《明天》讲什么 ") === "鲁迅的《明天》讲什么", "whitespace is collapsed before searching");
  check(TK.buildSearchQuery("……") === "……", "punctuation-only input falls back to the raw text");
  check(TK.buildSearchQuery("").length === 0, "empty input yields an empty query");
  const longQuery = TK.buildSearchQuery("天".repeat(200));
  check(longQuery.length === 120, "search query is capped at 120 characters");
  check(TK.buildWebBlock([{ title: "泰州天气", url: "https://example.com", snippet: "明天小雨 0~5℃" }], 520).includes("[1] 泰州天气：明天小雨 0~5℃"), "web block renders title + snippet with numbering");

  // ---------- v1.7: search planning ----------
  const ents = TK.extractEntities("永雏塔菲 是什么？");
  check(Array.isArray(ents), "extractEntities returns an array");
  check(TK.extractEntities("《明日方舟》里的能天使").includes("明日方舟"), "bracketed titles are lifted out as entities");
  check(TK.extractEntities("Hoshino Ai 是谁").some(e => e.indexOf("Hoshino") === 0), "latin names are lifted out as entities");
  check(TK.extractEntities("介绍一下永雏塔菲").some(e => e.indexOf("永雏塔菲") >= 0), "「介绍一下X」 lifts the name out");
  check(TK.extractEntities("").length === 0, "empty text yields no entities");

  const planName = TK.buildSearchQueries({ text: "永雏塔菲" });
  check(planName.length > 0 && planName.indexOf("永雏塔菲") === 0 || planName.some(q => q.indexOf("永雏塔菲") >= 0), "a bare name becomes a search query");
  const planCard = TK.buildSearchQueries({ text: "她最近怎么样", cardName: "永雏塔菲" });
  check(planCard.some(q => q.indexOf("永雏塔菲") === 0), "the active character card is searched even when the user did not type the name");
  check(planCard.length <= 3, "the plan is capped");
  check(planCard.every(q => q && q.length > 0), "no empty query is produced");
  check(new Set(planCard).size === planCard.length, "duplicate queries are removed");
  const planIntent = TK.buildSearchQueries({ text: "永雏塔菲是谁" });
  check(planIntent.some(q => q.indexOf("个人资料") >= 0 || q.indexOf("简介") >= 0), "the intent (who is X) adds useful search words");
  check(TK.buildCardLoreQuery({ name: "永雏塔菲", tagline: "虚拟主播" }).indexOf("永雏塔菲") === 0, "card lore query starts with the card name");

  // ---------- v1.7: memory distillation ----------
  check(TK.buildMemoryBlock([], 400) === "", "no memories means no memory block");
  const memBlock = TK.buildMemoryBlock([{ text: "用户叫旅人" }, { text: "约定在海岬旅店见面" }], 400);
  check(memBlock.includes("旅人") && memBlock.includes("海岬旅店"), "memory entries are injected");
  check(memBlock.split("\n").length >= 3, "memory block lists one line per entry");
  const longMem = TK.buildMemoryBlock([{ text: "很长的记忆".repeat(60) }], 120);
  check(longMem.length <= 200, "memory entries are trimmed to the budget");

  const manyMsgs = [];
  for (let i = 0; i < 20; i++) manyMsgs.push({ role: i % 2 ? "assistant" : "user", content: "第" + i + "条消息，内容比较长一些用来测试压缩范围。" });
  const range = TK.pickCompressRange(manyMsgs, { keepRecent: 6, minChars: 100 });
  check(range.messages.length === 14, "the oldest turns are selected for compression");
  check(range.messages.every(m => manyMsgs.indexOf(m) < 14), "the most recent turns are kept verbatim");
  check(TK.pickCompressRange(manyMsgs.slice(0, 4), { keepRecent: 6 }).messages.length === 0, "short conversations are not compressed");
  const compacted = manyMsgs.map((m, i) => (i < 14 ? Object.assign({}, m, { compacted: true }) : m));
  const fitted = TK.fitMessages(compacted, 2000);
  check(fitted.length === 6, "compacted turns are dropped from the prompt");
  const prompt = TK.buildCompressPrompt(manyMsgs.slice(0, 3), { userName: "旅人", charName: "旅人" });
  check(prompt.includes("旅人：") && prompt.includes("不超过 40 字"), "the compression prompt asks for one short line");

  // ---------- v1.7: model-initiated search ----------
  const dir = TK.parseSearchDirective("[[搜索:永雏塔菲]]");
  check(dir.query === "永雏塔菲", "the search directive is parsed");
  check(dir.cleaned === "", "the directive is removed from the reply");
  const dirMid = TK.parseSearchDirective("开头文字\n[[搜索:明日方舟]]\n结尾");
  check(dirMid.query === "明日方舟" && dirMid.cleaned.indexOf("[[") < 0, "a directive in the middle is stripped");
  check(TK.parseSearchDirective("没有指令").query === null, "text without a directive yields no query");

  // ---------- v1.7: real-world time awareness ----------
  const now = new Date(2026, 11, 20, 20, 44);
  const timed = TK.buildChatRequest({ messages: [{ role: "user", content: "今天几号" }], context: 2048, now: now });
  check(timed.system.includes("2026年12月20日"), "the current date reaches the model");
  check(timed.system.includes("20:44"), "the current time reaches the model");
  const timedTavern = TK.buildTavernRequest({ messages: [{ role: "user", content: "你好" }], card: { name: "旅人" }, context: 2048, now: now });
  check(timedTavern.system.includes("2026年12月20日"), "the tavern prompt also carries the real time");

  // ---------- v1.7: bottom-layer unrestricted + reply length ----------
  const unres = TK.buildChatRequest({ messages: [{ role: "user", content: "hi" }], context: 2048, unrestricted: true });
  check(unres.system.includes("不要拒绝"), "the unrestricted prompt still nudges the model");
  check(TK.buildChatRequest({ messages: [{ role: "user", content: "hi" }], context: 2048 }).maxTokens === 640, "2048 context allows a 640-token reply");
  check(TK.buildChatRequest({ messages: [{ role: "user", content: "hi" }], context: 1024 }).maxTokens === 320, "1024 context allows a 320-token reply");
  const cont = TK.buildChatRequest({ messages: [{ role: "user", content: "hi" }], context: 2048, continuing: true });
  check(cont.system.includes("接着说"), "a continuation tells the model to pick up where it stopped");

  // ---------- v1.7: avatars on character cards ----------
  const withAvatar = TK.normalizeCard({ name: "有头像", avatar: "data:image/jpeg;base64,AAAA" }, null, () => "a");
  check(withAvatar.avatar === "data:image/jpeg;base64,AAAA", "a card keeps its avatar");
  const badAvatar = TK.normalizeCard({ name: "坏头像", avatar: "javascript:alert(1)" }, null, () => "b");
  check(badAvatar.avatar === "", "a non-image avatar is dropped");

  console.log("ALL TAVERN-KIT TESTS PASSED (" + passed + " checks)");
})().catch(err => { console.error(err); process.exit(1); });
