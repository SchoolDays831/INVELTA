/* INVELTA — WebView UI controller (local model chat + tavern). */
(function () {
  "use strict";

  var bridge = window.DshGoLite;
  if (!bridge) { return; }
  var TK = window.TavernKit;

  function $(id) { return document.getElementById(id); }
  function parseJson(s, fallback) { try { return JSON.parse(s); } catch (e) { return fallback; } }
  function clampInt(v, lo, hi) { v = parseInt(v, 10); if (isNaN(v)) v = lo; return Math.max(lo, Math.min(hi, v)); }
  function pad2(n) { return n < 10 ? "0" + n : String(n); }
  function fmtTime(ts) { var d = new Date(ts || Date.now()); if (isNaN(d.getTime())) d = new Date(); return pad2(d.getHours()) + ":" + pad2(d.getMinutes()); }
  function fmtDate(ts) { var d = new Date(ts || Date.now()); if (isNaN(d.getTime())) d = new Date(); return (d.getMonth() + 1) + "/" + d.getDate(); }
  function fmtMb(mb) { if (!mb) return "—"; return mb >= 1024 ? (mb / 1024).toFixed(1) + " GB" : Math.round(mb) + " MB"; }
  function fmtNum(n) { return (typeof n === "number" && isFinite(n)) ? n.toFixed(1) : "—"; }
  function mk(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = String(text); return e; }
  function clearNode(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }
  function safeGet(key, fallback) { try { var raw = window.localStorage.getItem(key); return raw === null ? fallback : JSON.parse(raw); } catch (e) { return fallback; } }
  function safeSet(key, val) { try { window.localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; } }

  var KEY = "dshgo_lite_state_v1";
  var CHAT_BG_KEY = "dshgo_lite_bg_v1";
  // One contour = one memory entry. Every 5000 tokens of conversation the
  // oldest turns are distilled into a single short "memory" line, so the
  // context window keeps growing in usefulness without growing in tokens.
  var CONTOUR_STEP = 5000;
  var CONTOUR_MAX_LIMIT = 12;
  // Keep the most recent turns verbatim; everything older is compressible.
  var MEMORY_KEEP_RECENT = 6;
  var MEMORY_MAX_ENTRIES = 12;
  var DEVICE = parseJson(bridge.getDeviceInfo(), {});
  var IS_MOCK = !!DEVICE.preview;
  var MODEL_ID = DEVICE.apiModelId || "qwen3.5-0.8b";
  var APP_VERSION = DEVICE.appVersion || "2.0.0";

  // Interface styles. 终末地 is the default; 简约 (plain) is the white-space look.
  var STYLE_IDS = { endfield: 1, plain: 1 };
  var STYLE_ORDER = ["endfield", "plain"];
  var STYLE_LABELS = { endfield: "终末地", plain: "简约" };
  function nextStyle(style) {
    var i = STYLE_ORDER.indexOf(style);
    return STYLE_ORDER[(i < 0 ? 0 : i + 1) % STYLE_ORDER.length];
  }

  // Model library metadata. Native owns the files & downloader; this is the UI
  // catalogue (also available in the desktop preview where the mock bridge fakes
  // downloads). IDs must stay in sync with MainActivity.ModelSpec.
  var MODEL_CATALOG = {
    "qwen3.5-0.8b": {
      id: "qwen3.5-0.8b", shortName: "Qwen3.5-0.8B", engineTitle: "本地 Qwen", authorName: "本地 Qwen", inputName: "本地 Qwen",
      rawName: "Qwen3.5-0.8B Q4_K_M", apiId: "qwen3.5-0.8b", tag: "内置 · 0.8B · 轻量快速",
      desc: "内置的轻量聊天模型，断网可用，4 GB 手机也能跑；聊天与酒馆通用。",
      bytes: 532517120, license: "Apache-2.0", source: "内置", modes: "聊天 + 酒馆", quant: "Q4_K_M", bundled: true,
      sha256: "bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517", url: ""
    },
    "qwen3.5-2b-magic-rp": {
      id: "qwen3.5-2b-magic-rp", shortName: "Qwen3.5-2B-magic-RP", engineTitle: "Qwen 2B · 角色扮演", authorName: "Qwen 2B", inputName: "Qwen 2B",
      rawName: "Qwen3.5-2B-magic-RP Q4_K_M", apiId: "qwen3.5-2b-magic-rp", tag: "下载 · 2B · 角色扮演",
      desc: "基于 Qwen3.5-2B 的中文角色扮演微调：第三人称旁白 + 第一人称台词，回复较短。从 ModelScope 下载到本机并校验 SHA-256；建议 6 GB+ 内存、8 核设备。",
      bytes: 1274396416, license: "Apache-2.0", source: "ModelScope · mfyxxxn", modes: "聊天 + 酒馆", quant: "Q4_K_M", bundled: false,
      sha256: "d71c31ea44dbf92696cdf16bd91c8eaa9ee73f2eeba2ac250dc4ac6eaa91176d",
      url: "https://www.modelscope.cn/models/mfyxxxn/Qwen3.5-2B-magic-RP-gguf/resolve/master/Qwen3.5-2B-magic-RP-Q4_K_M.gguf",
      // Sampling recommended by the model card: temp 0.8–0.95, top_p 0.90–0.95,
      // top_k 40, repeat_penalty 1.05–1.10.
      sampling: { topP: 0.92, topK: 40, repeatPenalty: 1.08, chatTemp: 0.85, tavernTemp: 0.9 }
    }
  };
  var DEFAULT_SAMPLING = { topP: 0.9, topK: 32, repeatPenalty: 1.15 };
  var MODEL_ORDER = ["qwen3.5-0.8b", "qwen3.5-2b-magic-rp"];
  function modelMeta(id) { return MODEL_CATALOG[id] || MODEL_CATALOG["qwen3.5-0.8b"]; }
  function currentModelMeta() { return modelMeta(settings.modelId); }
  function samplingFor(meta, scope, baseTemp) {
    var sp = (meta && meta.sampling) || DEFAULT_SAMPLING;
    var temp = baseTemp;
    if (scope === "chat" && sp.chatTemp) temp = sp.chatTemp;
    if (scope === "tavern" && sp.tavernTemp) temp = sp.tavernTemp;
    return { temperature: temp, topP: sp.topP, topK: sp.topK, repeatPenalty: sp.repeatPenalty };
  }
  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + " GB";
    if (n >= 1048576) return Math.round(n / 1048576) + " MB";
    if (n >= 1024) return Math.round(n / 1024) + " KB";
    return n + " B";
  }

  // Element references.
  var app = $("app"), input = $("input"), btnSend = $("btn-send"), btnNewChat = $("btn-new-chat");
  var toastEl = $("toast"), modalRoot = $("modal-root"), modalBody = $("modal-body"), modalTitle = $("modal-title"), modalKicker = $("modal-kicker");
  var headerTitle = $("header-title"), headerStatus = $("header-status"), headerDot = $("header-dot");
  var tabs = { chat: $("tab-chat"), tavern: $("tab-tavern") };
  var barTitle = $("bar-title"), barSub = $("bar-sub"), barMenu = $("btn-bar-menu");
  var tabBar = { chat: $("tabbar-chat"), tavern: $("tabbar-tavern"), settings: $("tabbar-settings") };
  var drawerRoot = $("drawer-root"), drawerList = $("drawer-list"), drawerCount = $("drawer-count");
  var panels = { chat: $("panel-chat"), tavern: $("panel-tavern") };
  var chatMessages = $("chat-messages"), tavernMessages = $("tavern-messages");
  var tavernHome = $("tavern-home"), tavernRoom = $("tavern-room"), cardsGrid = $("cards-grid"), cardsEmpty = $("cards-empty");
  var composer = $("composer"), fileImport = $("file-import");
  var apiPill = $("btn-api"), stylePill = $("btn-style"), settingsBtn = $("btn-settings");
  var unrestrictedChip = $("btn-unrestricted-chip"), unrestrictedChipLabel = $("unrestricted-chip-label");
  var webSearchChip = $("btn-websearch-chip"), webSearchChipLabel = $("websearch-chip-label");
  var bootScreen = $("boot-screen");
  // 终末地官网同款模式切换加载层（真进度，见 switchMode / runModeSwitch）
  var modeLoader = $("mode-loader");
  var mlPctEl = $("ml-pct"), mlBarEl = $("ml-bar"), mlStatusEl = $("ml-status"), mlTargetEl = $("ml-target"), mlDotsEl = $("ml-dots");

  // Preset seeds are tuned so each one lands in a distinct OKLCH hue family
  // (names match DshMonet.buildPalette(seed).name).
  var THEME_PRESETS = [
    { name: "暮光紫", seed: "#8b7cf6" },
    { name: "鸢尾紫", seed: "#b46be0" },
    { name: "湖海蓝", seed: "#2a9df4" },
    { name: "薄荷青", seed: "#2fb5a8" },
    { name: "苔原绿", seed: "#3fa66b" },
    { name: "银杏黄", seed: "#e8c04a" },
    { name: "蜜桃橙", seed: "#f2795b" },
    { name: "玫瑰红", seed: "#e86aa6" }
  ];
  var DEFAULT_SEED = "#8b7cf6";
  var SEED_RE = /^#[0-9a-fA-F]{6}$/;

  // Device-derived defaults.
  function defaultSettings() {
    var abi = String(DEVICE.abi || "");
    var is32Bit = abi !== "" && abi.indexOf("64") < 0;
    var lowMem = !!DEVICE.lowRam || (DEVICE.totalMemMb && DEVICE.totalMemMb < 3500);
    var lowSpec = is32Bit || lowMem;
    return {
      threads: lowSpec ? 2 : clampInt(DEVICE.defaultThreads || 4, 1, 6),
      context: lowSpec ? 1024 : ((DEVICE.defaultContext || 2048) <= 1024 ? 1024 : 2048),
      unrestricted: false,
      soundEnabled: true,
      webSearch: false,
      tavilyKey: "",
      cloudEnabled: false,
      cloudBaseUrl: "",
      cloudApiKey: "",
      cloudModel: "",
      chatBg: false,
      apiPort: 8787,
      apiEnabled: false,
      apiLan: false,
      userName: "你",
      motionMode: "eco",
      motionDefault: 2,
      contourMax: 5,
      modelId: "qwen3.5-0.8b",
      theme: "system",
      seedMode: "wallpaper",
      seed: DEFAULT_SEED
    };
  }
  function blankChatSession() {
    return { id: TK.mkId("s"), title: "", createdAt: Date.now(), updatedAt: Date.now(), messages: [], memories: [] };
  }
  function blankState() {
    var firstSession = blankChatSession();
    return { version: 1, style: "endfield", styleDefault: 2, mode: "chat", settings: defaultSettings(), chat: { sessions: [firstSession], activeId: firstSession.id }, tavern: { cards: [], chats: {}, memories: {}, activeCardId: null }, usage: { totalTokens: 0 } };
  }

  // Memory entries are the distilled form of old turns. One entry is created
  // per contour step (5000 tokens) and holds only what still matters.
  function normalizeMemories(list) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (!m) continue;
      var text = String(m.text === undefined || m.text === null ? "" : m.text).replace(/\s+/g, " ").trim();
      if (!text) continue;
      if (text.length > 200) text = text.slice(0, 200);
      out.push({ text: text, ts: Number(m.ts) || Date.now() });
    }
    return out.slice(-MEMORY_MAX_ENTRIES);
  }

  function normalizeMessage(m, allowStreaming) {
    if (!m || typeof m !== "object") return null;
    if (m.streaming && !allowStreaming) return null;
    var role = m.role === "assistant" ? "assistant" : (m.role === "user" ? "user" : "");
    if (!role) return null;
    var content = m.content === undefined || m.content === null ? "" : String(m.content);
    if (content.length > 16000) content = content.slice(0, 16000);
    var out = { role: role, content: content, ts: Number(m.ts) || Date.now() };
    if (m.error) out.error = String(m.error);
    if (m.finish) out.finish = String(m.finish);
    if (m.stats && typeof m.stats === "object") out.stats = m.stats;
    if (m.feedback === "up" || m.feedback === "down") out.feedback = m.feedback;
    if (m.compacted) out.compacted = true;
    if (m.genMs) out.genMs = Math.max(1, Math.floor(m.genMs));
    if (Array.isArray(m.sources) && m.sources.length) {
      var srcs = [];
      for (var si = 0; si < m.sources.length && si < 6; si++) {
        var s0 = m.sources[si] || {};
        var t0 = String(s0.title === undefined || s0.title === null ? "" : s0.title).slice(0, 120);
        var u0 = String(s0.url === undefined || s0.url === null ? "" : s0.url).slice(0, 400);
        if (t0 || u0) srcs.push({ title: t0, url: u0 });
      }
      if (srcs.length) out.sources = srcs;
    }
    return out;
  }
  function normalizeMessages(list) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length; i++) { var m = normalizeMessage(list[i]); if (m) out.push(m); }
    return out;
  }
  function fixInterrupted(list) {
    if (list.length && list[list.length - 1].role === "user") {
      list.push({ role: "assistant", content: "", ts: Date.now(), error: "interrupted" });
    }
    return list;
  }
  function cleanSettings(raw) {
    raw = raw && typeof raw === "object" ? raw : {};
    var d = defaultSettings();
    return {
      threads: clampInt(raw.threads || d.threads, 1, 6),
      context: (raw.context === 1024 || raw.context === 2048) ? raw.context : d.context,
      unrestricted: !!raw.unrestricted,
      // A state saved before v1.8 has no soundEnabled key: keep sound on.
      soundEnabled: raw.soundEnabled === undefined || raw.soundEnabled === null ? true : !!raw.soundEnabled,
      webSearch: !!raw.webSearch,
      tavilyKey: String(raw.tavilyKey === undefined || raw.tavilyKey === null ? "" : raw.tavilyKey).trim().slice(0, 200),
      cloudEnabled: !!raw.cloudEnabled,
      cloudBaseUrl: String(raw.cloudBaseUrl === undefined || raw.cloudBaseUrl === null ? "" : raw.cloudBaseUrl).trim().slice(0, 300),
      cloudApiKey: String(raw.cloudApiKey === undefined || raw.cloudApiKey === null ? "" : raw.cloudApiKey).trim().slice(0, 400),
      cloudModel: String(raw.cloudModel === undefined || raw.cloudModel === null ? "" : raw.cloudModel).trim().slice(0, 120),
      chatBg: !!raw.chatBg,
      apiPort: clampInt(raw.apiPort || 8787, 1024, 65535),
      apiEnabled: !!raw.apiEnabled,
      apiLan: !!raw.apiLan,
      userName: String(raw.userName === undefined || raw.userName === null ? "你" : raw.userName).replace(/\s+/g, " ").trim().slice(0, 16) || "你",
    // v0.4.0: default switched to 省电. A state saved by the earlier build has no
    // motionDefault marker, so migrate it to 省电 once; after that, a manual
    // 灵动 choice is preserved across reloads.
    motionMode: raw.motionDefault === 2 ? (raw.motionMode === "lively" ? "lively" : "eco") : "eco",
    motionDefault: 2,
      contourMax: clampInt(raw.contourMax === undefined ? 5 : raw.contourMax, 1, CONTOUR_MAX_LIMIT),
      modelId: MODEL_CATALOG[raw.modelId] ? raw.modelId : "qwen3.5-0.8b",
      theme: (raw.theme === "light" || raw.theme === "dark") ? raw.theme : "system",
      seedMode: raw.seedMode === "manual" ? "manual" : (raw.seedMode === "wallpaper" ? "wallpaper" : "wallpaper"),
      seed: (typeof raw.seed === "string" && SEED_RE.test(raw.seed)) ? raw.seed.toLowerCase() : DEFAULT_SEED
    };
  }
  function normalizeState(raw) {
    var d = blankState();
    if (!raw || typeof raw !== "object") return d;
    // v0.6.0: 终末地 is the default style. A state saved by an earlier build has
    // no styleDefault marker, so migrate it to 终末地 once; after that a manual
    // 简约 choice is preserved across reloads. v0.7.1 dropped the 液态玻璃 style
    // and v0.8 renamed the 简约 id from "wechat" to "plain", so both legacy ids
    // fall back / map forward instead of pointing at a missing style.
    var rawStyle = raw.style === "wechat" ? "plain" : raw.style;
    if (raw.styleDefault === 2 && STYLE_IDS[rawStyle]) d.style = rawStyle;
    d.styleDefault = 2;
    d.mode = raw.mode === "tavern" ? "tavern" : "chat";
    d.settings = cleanSettings(raw.settings);
    // v1.1: chat is a list of sessions. A state saved before that has a single
    // chat.messages array; wrap it into one session so history is kept.
    var rawChat = raw.chat && typeof raw.chat === "object" ? raw.chat : {};
    d.chat = { sessions: [], activeId: "" };
    var seenSessions = {};
    if (Array.isArray(rawChat.sessions)) {
      for (var si = 0; si < rawChat.sessions.length; si++) {
        var rs = rawChat.sessions[si];
        if (!rs || typeof rs !== "object") continue;
        var sid = typeof rs.id === "string" && rs.id ? rs.id.slice(0, 48) : TK.mkId("s");
        if (seenSessions[sid]) sid = TK.mkId("s");
        seenSessions[sid] = 1;
        var sessMsgs = fixInterrupted(normalizeMessages(rs.messages));
        d.chat.sessions.push({
          id: sid,
          title: typeof rs.title === "string" ? rs.title.slice(0, 60) : "",
          createdAt: Number(rs.createdAt) || (sessMsgs.length ? Number(sessMsgs[0].ts) || Date.now() : Date.now()),
          updatedAt: Number(rs.updatedAt) || (sessMsgs.length ? Number(sessMsgs[sessMsgs.length - 1].ts) || Date.now() : Date.now()),
          messages: sessMsgs,
          memories: normalizeMemories(rs.memories)
        });
      }
    }
    if (!d.chat.sessions.length) {
      var legacyMsgs = fixInterrupted(normalizeMessages(rawChat.messages));
      var legacySession = blankChatSession();
      legacySession.messages = legacyMsgs;
      if (legacyMsgs.length) {
        legacySession.createdAt = Number(legacyMsgs[0].ts) || legacySession.createdAt;
        legacySession.updatedAt = Number(legacyMsgs[legacyMsgs.length - 1].ts) || legacySession.updatedAt;
      }
      d.chat.sessions.push(legacySession);
    }
    var wantActive = typeof rawChat.activeId === "string" ? rawChat.activeId : "";
    var activeExists = false;
    for (var ai = 0; ai < d.chat.sessions.length; ai++) if (d.chat.sessions[ai].id === wantActive) { activeExists = true; break; }
    d.chat.activeId = activeExists ? wantActive : d.chat.sessions[d.chat.sessions.length - 1].id;
    var cards = Array.isArray(raw.tavern && raw.tavern.cards) ? raw.tavern.cards : [];
    var seen = {};
    for (var i = 0; i < cards.length; i++) {
      var c = TK.normalizeCard(cards[i], null, TK.mkId);
      if (!c) continue;
      if (!c.name) c.name = "未命名角色";
      if (seen[c.id]) c.id = TK.mkId("card");
      seen[c.id] = true;
      c.created = Number(cards[i].created) || c.created;
      c.updated = Number(cards[i].updated) || c.updated;
      d.tavern.cards.push(c);
    }
    var chats = raw.tavern && raw.tavern.chats && typeof raw.tavern.chats === "object" ? raw.tavern.chats : {};
    for (var j = 0; j < d.tavern.cards.length; j++) {
      var card = d.tavern.cards[j];
      d.tavern.chats[card.id] = fixInterrupted(normalizeMessages(chats[card.id]));
    }
    var rawMem = raw.tavern && raw.tavern.memories && typeof raw.tavern.memories === "object" ? raw.tavern.memories : {};
    for (var mk = 0; mk < d.tavern.cards.length; mk++) {
      d.tavern.memories[d.tavern.cards[mk].id] = normalizeMemories(rawMem[d.tavern.cards[mk].id]);
    }
    var active = raw.tavern && raw.tavern.activeCardId;
    d.tavern.activeCardId = active && seen[active] ? active : null;
    if (d.mode === "tavern" && !d.tavern.activeCardId) { /* stay on card home */ }
    var rawUsage = raw.usage && Number(raw.usage.totalTokens);
    if (isFinite(rawUsage) && rawUsage >= 0) d.usage.totalTokens = Math.floor(rawUsage);
    else d.usage.totalTokens = fallbackUsageTokens(d);
    return d;
  }

  var state = normalizeState(safeGet(KEY, null));
  var settings = state.settings;

  var engine = { state: "idle", message: "", progress: 0, error: "", info: {}, rssMb: 0, threads: 0, context: 0 };
  var ui = {
    generating: null, modal: null, reqSeq: 0, stopRequested: false, toastTimer: null,
    lastStats: null, viewportH: 0,
    windowCount: { chat: 0, tavern: 0 }, settingsTimer: 0,
    modelDownload: null, pendingUseModel: "", modelErrors: {}, restartApiOnReady: false,
    compress: null, avatarTarget: null,
    api: { state: "stopped", port: 0, allowLan: false, error: "", baseUrl: "" }
  };

  function saveState() { if (!safeSet(KEY, state)) { /* storage full or disabled: keep running in memory */ } }

  // ------------------------------------------------------------------
  // Monet dynamic colour + theme (follow system / light / dark)
  // ------------------------------------------------------------------
  var MONET = window.DshMonet || null;
  var nativeTheme = { seed: "", seedSource: "none", dark: false, sdk: 0 };
  var themeNow = { mode: "light", seed: DEFAULT_SEED, seedName: "暮光紫", palette: null };

  function isValidSeed(v) { return typeof v === "string" && SEED_RE.test(v); }
  function readNativeTheme() {
    try {
      if (bridge && typeof bridge.getThemeInfo === "function") {
        var raw = bridge.getThemeInfo();
        var info = raw ? (typeof raw === "string" ? parseJson(raw, null) : raw) : null;
        if (info && typeof info === "object") {
          if (isValidSeed(info.seed)) nativeTheme.seed = info.seed.toLowerCase();
          if (typeof info.seedSource === "string") nativeTheme.seedSource = info.seedSource;
          nativeTheme.dark = !!info.dark;
          nativeTheme.sdk = Number(info.sdk) || 0;
        }
      }
    } catch (e) {}
  }
  function systemPrefersDark() {
    try { return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches); } catch (e) { return false; }
  }
  function resolveThemeMode() {
    if (settings.theme === "light" || settings.theme === "dark") return settings.theme;
    if (nativeTheme.sdk > 0) return nativeTheme.dark ? "dark" : "light";
    return systemPrefersDark() ? "dark" : "light";
  }
  function effectiveSeed() {
    if (settings.seedMode === "wallpaper" && isValidSeed(nativeTheme.seed)) return nativeTheme.seed.toLowerCase();
    if (settings.seedMode === "wallpaper") return isValidSeed(settings.seed) ? settings.seed : DEFAULT_SEED;
    return isValidSeed(settings.seed) ? settings.seed.toLowerCase() : DEFAULT_SEED;
  }
  function wallpaperSeedAvailable() { return isValidSeed(nativeTheme.seed); }
  // Page background the system bars and the theme-color meta should match.
  // 终末地 keeps its own paper / smoke surfaces; 简约 keeps neutral white / near-black.
  function surfaceColor(mode) {
    if (state.style === "endfield") return mode === "dark" ? "#0f1013" : "#f1f2ee";
    return mode === "dark" ? "#0f0f10" : "#ffffff";
  }
  function applySystemBars() {
    var mode = themeNow.mode;
    var bg = surfaceColor(mode);
    var lightBackground = mode === "light";
    try {
      if (bridge && typeof bridge.setSystemBars === "function") bridge.setSystemBars(bg, lightBackground);
      else if (bridge && typeof bridge.setChrome === "function") bridge.setChrome(state.style);
    } catch (e) {}
  }
  function applyTheme(opts) {
    opts = opts || {};
    var mode = resolveThemeMode();
    var seed = effectiveSeed();
    var palette = null;
    if (MONET) {
      try { palette = MONET.applyPalette(seed); } catch (e) { palette = null; }
    }
    if (!palette) palette = { seed: seed, name: "", vars: {} };
    themeNow.mode = mode;
    themeNow.seed = seed;
    themeNow.seedName = palette.name || "";
    themeNow.palette = palette;
    document.documentElement.setAttribute("data-theme", mode);
    document.documentElement.style.colorScheme = mode;
    app.setAttribute("data-theme", mode);
    // theme-colour meta follows the active background so the status bar blends in.
    try {
      var meta = document.querySelector('meta[name="theme-color"]');
      var bg = surfaceColor(mode);
      if (meta && bg) meta.setAttribute("content", bg);
    } catch (e) {}
    updateThemeIndicators();
    applySystemBars();
    if (ui.modal === "settings" && opts.refreshModal !== false) openSettings(true);
  }
  function updateThemeIndicators() {
    var icon = $("theme-pill-icon");
    var label = $("theme-pill-label");
    var btn = $("btn-theme");
    if (!btn || !icon || !label) return;
    var mode = themeNow.mode;
    var use = mode === "dark" ? "#i-theme-moon" : "#i-theme-sun";
    icon.innerHTML = '<use href="' + use + '"/>';
    var text = mode === "dark" ? "深色" : "浅色";
    label.textContent = text;
    var aria = "当前" + text + "主题，点按切换主题";
    btn.setAttribute("aria-label", aria);
    btn.title = aria;
  }
  function setThemeMode(mode, opts) {
    opts = opts || {};
    if (mode !== "light" && mode !== "dark" && mode !== "system") mode = "system";
    settings.theme = mode;
    saveState();
    applyTheme({ refreshModal: opts.refreshModal !== false });
    if (opts.userAction) toast(mode === "system" ? "主题：跟随系统" : (mode === "dark" ? "主题：深色" : "主题：浅色"));
  }
  function setSeed(seed, mode, opts) {
    opts = opts || {};
    if (isValidSeed(seed)) settings.seed = seed.toLowerCase();
    if (mode === "wallpaper" || mode === "manual") settings.seedMode = mode;
    saveState();
    applyTheme({ refreshModal: opts.refreshModal !== false });
    if (opts.userAction) {
      var nm = themeNow.seedName ? themeNow.seedName + " · " : "";
      toast(msgForSeed());
      function msgForSeed() {
        if (settings.seedMode === "wallpaper" && wallpaperSeedAvailable()) return "已启用莫奈动态取色：从壁纸取色（" + nm + themeNow.seed + "）";
        return "已切换取色：" + nm + themeNow.seed;
      }
    }
  }
  function cycleTheme() {
    var order = ["system", "light", "dark"];
    var next = order[(order.indexOf(settings.theme) + 1) % order.length];
    setThemeMode(next, { userAction: true });
  }
  window.__DSHGO_NATIVE_THEME__ = function (payload) {
    var info = payload;
    try { if (typeof payload === "string") info = JSON.parse(payload); } catch (e) { return; }
    if (!info || typeof info !== "object") return;
    if (isValidSeed(info.seed)) nativeTheme.seed = info.seed.toLowerCase();
    if (typeof info.seedSource === "string") nativeTheme.seedSource = info.seedSource;
    if (info.dark !== undefined) nativeTheme.dark = !!info.dark;
    if (info.sdk !== undefined) nativeTheme.sdk = Number(info.sdk) || nativeTheme.sdk;
    applyTheme();
  };
  // Re-evaluate when the system switches between light and dark while following system.
  try {
    var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    if (mq && mq.addEventListener) mq.addEventListener("change", function () { if (settings.theme === "system" && nativeTheme.sdk === 0) applyTheme(); });
  } catch (e) {}


  // ------------------------------------------------------------------
  // Token usage, contour progression and motion mode
  // ------------------------------------------------------------------
  function fmtInt(n) {
    return String(Math.max(0, Math.floor(Number(n) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  function estimateTokens(text) {
    var s = String(text === undefined || text === null ? "" : text);
    if (!s) return 0;
    var cjkRe = /[\u2e80-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;
    var cjk = (s.match(cjkRe) || []).length;
    var rest = s.replace(cjkRe, " ");
    var words = rest.match(/[A-Za-z0-9]+/g) || [];
    var latin = 0;
    for (var i = 0; i < words.length; i++) latin += Math.max(1, Math.ceil(words[i].length / 4));
    var punct = (rest.match(/[^\sA-Za-z0-9]/g) || []).length;
    return Math.max(1, cjk + latin + Math.round(punct * 0.5));
  }
  // Only model-generated text counts toward contours; user input never does.
  function msgTokenCount(m) {
    if (!m || m.role !== "assistant") return 0;
    if (m.stats && isFinite(m.stats.generatedTokens)) return Math.max(0, Math.floor(m.stats.generatedTokens));
    return estimateTokens(m.content);
  }
  function fallbackUsageTokens(snapshot) {
    var total = 0;
    var lists = [];
    if (snapshot.chat && Array.isArray(snapshot.chat.sessions)) {
      for (var cs = 0; cs < snapshot.chat.sessions.length; cs++) {
        var sess = snapshot.chat.sessions[cs];
        if (sess && Array.isArray(sess.messages)) lists.push(sess.messages);
      }
    }
    var chats = snapshot.tavern && snapshot.tavern.chats;
    if (chats && typeof chats === "object") for (var id in chats) if (Object.prototype.hasOwnProperty.call(chats, id) && Array.isArray(chats[id])) lists.push(chats[id]);
    for (var i = 0; i < lists.length; i++) for (var j = 0; j < lists[i].length; j++) total += msgTokenCount(lists[i][j]);
    return total;
  }
  function contourInfo() {
    var max = clampInt(settings && settings.contourMax !== undefined ? settings.contourMax : 5, 1, CONTOUR_MAX_LIMIT);
    // App-wide progress: how much the user has talked to the models in
    // total. One contour step = 5000 tokens = one distilled memory line.
    var total = Math.max(0, Math.floor((state && state.usage && state.usage.totalTokens) || 0));
    var earned = 1 + Math.floor(total / CONTOUR_STEP);
    var count = Math.min(max, earned);
    var nextAt = earned * CONTOUR_STEP;
    return { total: total, max: max, earned: earned, count: count, step: CONTOUR_STEP, nextAt: nextAt, remaining: Math.max(0, nextAt - total) };
  }
  function addUsageTokens(n) {
    n = Math.floor(Number(n) || 0);
    if (n <= 0) return;
    var before = contourInfo().count;
    if (!state.usage || typeof state.usage !== "object") state.usage = { totalTokens: 0 };
    state.usage.totalTokens = Math.max(0, Math.floor(Number(state.usage.totalTokens) || 0)) + n;
    var after = contourInfo().count;
    saveState();
    refreshContours();
    if (after > before) toast("等高线 +" + (after - before) + " · 累计对话约 " + fmtInt(state.usage.totalTokens) + " tokens");
  }
  function initTopoMotion() {
    var host = $("topo-milestones");
    if (!host || host.querySelector("svg")) return;
    var lines = Array.isArray(window.__DSHGO_TOPO_LINES__) ? window.__DSHGO_TOPO_LINES__ : [];
    if (!lines.length) return;
    var NS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "topo-motion");
    svg.setAttribute("viewBox", "0 0 1600 1000");
    svg.setAttribute("preserveAspectRatio", "xMidYMid slice");
    svg.setAttribute("aria-hidden", "true");
    for (var i = 0; i < lines.length; i++) {
      var g = document.createElementNS(NS, "g");
      g.setAttribute("class", "topo-unit");
      g.setAttribute("data-line", String(i + 1));
      var base = document.createElementNS(NS, "path");
      base.setAttribute("d", lines[i]);
      base.setAttribute("class", "topo-line");
      g.appendChild(base);
      var flow = document.createElementNS(NS, "path");
      flow.setAttribute("d", lines[i]);
      flow.setAttribute("class", "topo-flow");
      flow.setAttribute("pathLength", "100");
      g.appendChild(flow);
      svg.appendChild(g);
    }
    host.appendChild(svg);
  }
  function refreshContours() {
    var info = contourInfo();
    app.setAttribute("data-contours", String(info.count));
    var host = $("topo-milestones");
    if (host) {
      var units = host.querySelectorAll(".topo-unit");
      for (var i = 0; i < units.length; i++) {
        var on = i < info.count;
        units[i].classList.toggle("is-on", on);
        units[i].classList.toggle("is-latest", on && i === info.count - 1);
      }
    }
    var rail = $("rail-contour");
    if (rail) rail.textContent = pad2(info.count) + " / " + pad2(info.max);
    var now = $("contour-now");
    if (now) now.textContent = info.count + " / " + info.max + " 条";
    var totalEl = $("contour-total");
    if (totalEl) totalEl.textContent = fmtInt(info.total) + " tokens";
    var nextEl = $("contour-next");
    if (nextEl) nextEl.textContent = info.count >= info.max ? "已达当前上限" : ("距下一条 " + fmtInt(info.remaining) + " tokens");
    var bar = $("contour-bar-fill");
    if (bar) bar.style.width = (info.count >= info.max ? 100 : ((info.total % CONTOUR_STEP) / CONTOUR_STEP) * 100).toFixed(2) + "%";
    var capVal = $("contour-cap-value");
    if (capVal) capVal.textContent = String(info.max);
    var dec = $("contour-cap-dec"), inc = $("contour-cap-inc");
    if (dec) dec.disabled = info.max <= 1;
    if (inc) inc.disabled = info.max >= CONTOUR_MAX_LIMIT;
    var earnedEl = $("contour-earned");
    if (earnedEl) earnedEl.textContent = info.earned > info.max ? ("已累计解锁 " + info.earned + " 条，当前上限显示 " + info.count + " 条") : "";
  }
  function setMotionMode(mode, opts) {
    opts = opts || {};
    var next = mode === "eco" ? "eco" : "lively";
    settings.motionMode = next;
    app.setAttribute("data-motion", next);
    saveState();
    if (opts.userAction) toast(next === "eco" ? "已切换：省电 · 动效已削减" : "已切换：灵动 · 完整动效");
  }

  // ------------------------------------------------------------------
  // Generic helpers
  // ------------------------------------------------------------------
  function copyText(text) {
    function fallback() {
      try {
        var ta = document.createElement("textarea");
        ta.value = String(text === undefined || text === null ? "" : text);
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed"; ta.style.left = "-9999px"; ta.style.top = "0";
        document.body.appendChild(ta); ta.focus(); ta.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(ta);
        toast(ok ? "已复制" : "复制失败，请长按文本手动复制");
      } catch (e) { toast("复制失败，请手动复制"); }
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(String(text)).then(function () { toast("已复制"); }, fallback);
    } else fallback();
  }
  function toast(message, ms) {
    toastEl.textContent = message || "";
    toastEl.classList.add("is-show");
    if (ui.toastTimer) clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(function () { toastEl.classList.remove("is-show"); }, ms || 2400);
  }
  function initials(name) {
    var a = Array.from(String(name || "?").trim());
    return a.length ? a[0].toUpperCase() : "?";
  }
  var AVATAR_GRADIENTS = [
    "linear-gradient(135deg,#8fa6cf,#4b68a2)", "linear-gradient(135deg,#c39e84,#8d674c)",
    "linear-gradient(135deg,#7eb5a0,#3c7f6d)", "linear-gradient(135deg,#b18cc4,#6f4d91)",
    "linear-gradient(135deg,#c9a35d,#907130)", "linear-gradient(135deg,#85a9bd,#3c6a81)"
  ];
  function avatarGradient(name) {
    var s = String(name || ""), sum = 0;
    for (var i = 0; i < s.length; i++) sum = (sum * 31 + s.charCodeAt(i)) >>> 0;
    return AVATAR_GRADIENTS[sum % AVATAR_GRADIENTS.length];
  }
  function activeCard() {
    if (!state.tavern.activeCardId) return null;
    for (var i = 0; i < state.tavern.cards.length; i++) if (state.tavern.cards[i].id === state.tavern.activeCardId) return state.tavern.cards[i];
    return null;
  }
  function cardById(id) {
    for (var i = 0; i < state.tavern.cards.length; i++) if (state.tavern.cards[i].id === id) return state.tavern.cards[i];
    return null;
  }
  function ensureCardChat(cardId) {
    if (!Array.isArray(state.tavern.chats[cardId])) state.tavern.chats[cardId] = [];
    return state.tavern.chats[cardId];
  }
  function activeSession() {
    var list = state.chat && Array.isArray(state.chat.sessions) ? state.chat.sessions : [];
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === state.chat.activeId) return list[i];
    return list[0] || null;
  }
  function ensureActiveSession() {
    var s = activeSession();
    if (!s) { s = blankChatSession(); state.chat.sessions.push(s); state.chat.activeId = s.id; }
    return s;
  }
  function sessionTitle(s) {
    if (!s) return "新对话";
    if (s.title) return s.title;
    var msgs = s.messages || [];
    for (var i = 0; i < msgs.length; i++) {
      if (msgs[i] && msgs[i].role === "user") {
        var t = String(msgs[i].content || "").replace(/\s+/g, " ").trim();
        if (t) return t.length > 22 ? t.slice(0, 22) + "…" : t;
      }
    }
    for (var j = 0; j < msgs.length; j++) {
      var a = String((msgs[j] && msgs[j].content) || "").replace(/\s+/g, " ").trim();
      if (a) return a.length > 22 ? a.slice(0, 22) + "…" : a;
    }
    return "新对话";
  }
  function touchActiveSession() {
    var s = activeSession();
    if (s) s.updatedAt = Date.now();
  }
  function messagesForScope(scope) {
    if (scope === "chat") { var s = activeSession(); return s ? s.messages : null; }
    if (scope === "tavern") { var c = activeCard(); return c ? ensureCardChat(c.id) : null; }
    return null;
  }
  // Memory entries live next to the conversation they belong to.
  function memoriesForScope(scope) {
    if (scope === "chat") { var s = activeSession(); return s && Array.isArray(s.memories) ? s.memories : []; }
    if (scope === "tavern") {
      var c = activeCard();
      if (!c) return [];
      if (!state.tavern.memories[c.id]) state.tavern.memories[c.id] = [];
      return state.tavern.memories[c.id];
    }
    return [];
  }
  function setMemoriesForScope(scope, list) {
    var clean = normalizeMemories(list);
    if (scope === "chat") {
      var s = activeSession();
      if (s) s.memories = clean;
      return;
    }
    if (scope === "tavern") {
      var c = activeCard();
      if (c) state.tavern.memories[c.id] = clean;
    }
  }
  // Tokens generated inside one conversation. This is what decides how many
  // contour steps that conversation has earned — and therefore how many
  // memory lines it should hold.
  function scopeTokens(scope) {
    var list = messagesForScope(scope);
    if (!list) return 0;
    var total = 0;
    for (var i = 0; i < list.length; i++) total += msgTokenCount(list[i]);
    return total;
  }
  function scopeContours(scope) {
    return 1 + Math.floor(scopeTokens(scope) / CONTOUR_STEP);
  }
  // Turns the oldest messages of a conversation into one short memory line.
  // The model does the summarising; the app only decides what to compress.
  function maybeCompress(scope) {
    if (ui.compress) return;
    if (!engine.state || engine.state !== "ready") return;
    var list = messagesForScope(scope);
    if (!list || list.length < MEMORY_KEEP_RECENT + 4) return;
    var want = scopeContours(scope);
    var have = memoriesForScope(scope).length;
    if (want <= have) return;
    var range = TK.pickCompressRange(list, { keepRecent: MEMORY_KEEP_RECENT, minChars: 400 });
    if (!range.messages.length) return;
    var card = scope === "tavern" ? activeCard() : null;
    var prompt = TK.buildCompressPrompt(range.messages, {
      userName: settings.userName || "用户",
      charName: card ? card.name : "助手"
    });
    var id = nextRequestId() + "-compress";
    ui.compress = { id: id, scope: scope, buffer: "", messages: range.messages };
    try {
      bridge.generate(id, "你是一个对话记录整理员，只输出结论，不输出解释。",
        JSON.stringify([{ role: "user", content: prompt }]), 96, 0.3, 0.9, 40, 1.05);
    } catch (e) {
      ui.compress = null;
    }
  }
  function onCompressDone(ev) {
    var job = ui.compress;
    ui.compress = null;
    if (!job) return;
    if (!ev.ok) return;
    var text = sanitizeReply(job.buffer);
    if (!text) return;
    if (text.length > 200) text = text.slice(0, 200);
    var mems = memoriesForScope(job.scope).slice();
    mems.push({ text: text, ts: Date.now() });
    setMemoriesForScope(job.scope, mems);
    // The summarised turns stay visible in the UI but no longer eat context.
    for (var i = 0; i < job.messages.length; i++) {
      var m = job.messages[i];
      if (!m) continue;
      m.compacted = true;
    }
    saveState();
    refreshContours();
    if (ui.modal === "settings") openSettings(true);
  }
  function currentScope() {
    if (state.mode === "chat") return "chat";
    return activeCard() ? "tavern" : null;
  }
  function isCoarsePointer() {
    try { return window.matchMedia && window.matchMedia("(pointer: coarse)").matches; } catch (e) { return false; }
  }
  function errorText(code, scope) {
    switch (code) {
    case "context": return "上下文不够，这条没有生成。\n清掉较早的消息，或在设置里把上下文改成 2048。";
    case "engine": return "本地模型没有回应。确认模型已载入后重试。";
    case "empty": return "这次没有生成内容。";
      case "interrupted": return "生成被中断。";
    case "PROMPT_TOO_LONG": return "提示太长，本地模型一次吃不下这么多字。";
    case "refusal": return "模型三次都以拒绝开场，已拦下。换一种问法或再试一次。";
    case "cloud": return "云端接口没有回应。检查地址、Key 与模型名。";
    case "cloud_auth": return "云端接口拒绝了 API Key（401 / 403）。";
    case "cloud_http": return "云端接口返回了错误。";
    case "cloud_network": return "连不上云端接口，检查网络与地址。";
      default: return "生成失败。";
    }
  }

  // ------------------------------------------------------------------
  // Style / header / screen state
  // ------------------------------------------------------------------
  function setStyle(style, opts) {
    opts = opts || {};
    if (!STYLE_IDS[style]) style = "endfield";
    var previous = state.style;
    state.style = style;
    state.styleDefault = 2;
    document.documentElement.setAttribute("data-style", style);
    app.setAttribute("data-style", style);
    $("style-pill-label").textContent = STYLE_LABELS[style];
    var aria = "当前" + STYLE_LABELS[style] + "风格，点按切换到" + STYLE_LABELS[nextStyle(style)];
    stylePill.setAttribute("aria-label", aria);
    stylePill.title = aria;
    if (opts.persist !== false) saveState();
    applySystemBars();
    updateHeader();
    // Entering 终末地 plays 开机进入桌面; leaving it plays 锁屏.
    if (previous !== style) playSfx(style === "endfield" ? "boot" : "lock");
    if (opts.userAction) toast("界面风格：" + STYLE_LABELS[style]);
    if (ui.modal === "settings") openSettings(true);
  }
  function engineShortText() {
    if (engine.state === "ready") return "本机运行 · " + currentModelMeta().shortName;
    if (engine.state === "extracting") return "正在展开模型" + (engine.progress >= 0 ? " " + engine.progress + "%" : "…");
    if (engine.state === "loading") return "正在载入模型…";
    if (engine.state === "error") return "模型未载入，可在设置里重新载入";
    return "正在准备模型…";
  }
  function updateHeader() {
    app.setAttribute("data-engine", engine.state);
    var title, sub;
    if (state.mode === "chat") {
      title = currentModelMeta().engineTitle;
      sub = engineShortText();
    } else {
      var card = activeCard();
      if (card) {
        title = card.name || "未命名角色";
    sub = engine.state === "ready" ? "本机生成 · 只存本机" : engineShortText();
      } else {
        title = "酒馆";
    sub = engine.state === "ready" ? "角色卡和对话只保存在本机" : engineShortText();
      }
    }
    if (settings.cloudEnabled && settings.cloudModel) sub = "云端 · " + settings.cloudModel;
    headerTitle.textContent = title;
    headerStatus.textContent = sub;
    if (barTitle) barTitle.textContent = title;
    if (barSub) barSub.textContent = sub;
  }
  function updateApiIndicators() {
    app.classList.remove("api-running", "api-starting", "api-error");
    var s = ui.api.state;
    if (s === "running") app.classList.add("api-running");
    else if (s === "starting") app.classList.add("api-starting");
    else if (s === "error") app.classList.add("api-error");
    var label = "API 端口：" + apiStateLabel() + (s === "running" ? " · 端口 " + ui.api.port : "");
    apiPill.setAttribute("aria-label", label);
    apiPill.title = label;
  }
  function apiStateLabel() {
    switch (ui.api.state) {
      case "running": return "运行中";
      case "starting": return "启动中";
      case "error": return "启动失败";
      default: return "已停止";
    }
  }
  function updateUnrestrictedUi() {
    var on = !!settings.unrestricted;
    unrestrictedChip.setAttribute("aria-pressed", on ? "true" : "false");
    unrestrictedChipLabel.textContent = "解除限制";
  }
  function updateWebSearchUi() {
    if (!webSearchChip) return;
    var on = !!settings.webSearch;
    webSearchChip.setAttribute("aria-pressed", on ? "true" : "false");
    if (webSearchChipLabel) webSearchChipLabel.textContent = "联网搜索";
  }
  function updateRibbonAndComposer() {
    var modelLine = $("chat-model-line");
    if (modelLine) modelLine.textContent = currentModelMeta().rawName + " · " + (engine.state === "ready" ? "本机推理" : engineShortText());
    var chatMeta = $("chat-meta");
    if (chatMeta) chatMeta.textContent = "CTX " + settings.context;
    var composerMeta = $("composer-meta");
    if (composerMeta) composerMeta.textContent = "CTX " + settings.context + " · MAX " + (settings.context <= 1024 ? 320 : 640);
    updateUnrestrictedUi();
    updateWebSearchUi();
    updateComposerForScreen();
    updateApiIndicators();
    updateHeader();
  }
  function updateSendButton() {
    var busy = !!ui.generating;
    var ready = engine.state === "ready";
    if (busy) {
      btnSend.classList.add("is-stop");
      $("send-label").textContent = ui.stopRequested ? "停止中" : "停止";
      btnSend.setAttribute("aria-label", "停止生成");
      btnSend.disabled = !!ui.stopRequested;
    } else {
      btnSend.classList.remove("is-stop");
      $("send-label").textContent = "发送";
      btnSend.setAttribute("aria-label", "发送消息");
      btnSend.disabled = !ready || !input.value.trim();
    }
    var charCount = $("char-count"); if (charCount) charCount.textContent = input.value.length + " / 2000";
  }
  function updateComposerForScreen() {
    var scope = currentScope();
    var show = !!scope;
    composer.hidden = !show;
    if (!show) return;
    var busy = !!ui.generating;
    var card = scope === "tavern" ? activeCard() : null;
    input.disabled = busy || engine.state !== "ready";
    input.placeholder = scope === "chat" ? ("给" + currentModelMeta().inputName + " 发消息…") : ("对" + ((card && card.name) || "角色") + "说点什么…");
    btnNewChat.disabled = busy;
    updateSendButton();
  }
  function updateRoomBar(card) {
    $("room-avatar").textContent = initials(card.name);
    $("room-avatar").style.background = avatarGradient(card.name);
    $("room-name").textContent = card.name || "未命名角色";
    var tag = card.tagline || card.description || "";
    tag = tag.replace(/\s+/g, " ").trim();
    if (tag.length > 42) tag = tag.slice(0, 42) + "…";
    $("room-tagline").textContent = tag || "酒馆对话 · 仅本机模型";
    $("room-avatar").setAttribute("aria-hidden", "true");
  }
  function updateScreen() {
    app.setAttribute("data-mode", state.mode);
    tabs.chat.classList.toggle("is-active", state.mode === "chat");
    tabs.tavern.classList.toggle("is-active", state.mode === "tavern");
    tabs.chat.setAttribute("aria-current", state.mode === "chat" ? "page" : "false");
    tabs.tavern.setAttribute("aria-current", state.mode === "tavern" ? "page" : "false");
    if (tabBar.chat && tabBar.tavern) {
      tabBar.chat.classList.toggle("is-active", state.mode === "chat");
      tabBar.tavern.classList.toggle("is-active", state.mode === "tavern");
      tabBar.chat.setAttribute("aria-current", state.mode === "chat" ? "page" : "false");
      tabBar.tavern.setAttribute("aria-current", state.mode === "tavern" ? "page" : "false");
    }
    panels.chat.classList.toggle("is-active", state.mode === "chat");
    panels.tavern.classList.toggle("is-active", state.mode === "tavern");
    var card = activeCard();
    var inRoom = state.mode === "tavern" && !!card;
    tavernHome.hidden = inRoom;
    tavernRoom.hidden = !inRoom;
    if (state.mode === "tavern") {
      if (inRoom) { updateRoomBar(card); renderMessages("tavern", true); }
      else { renderCards(); }
    } else {
      renderMessages("chat", true);
    }
    updateHeader();
    updateRibbonAndComposer();
  }
  // ------------------------------------------------------------------
  // Mode switch loader — 终末地官网同款开屏动画（真进度）
  // 百分比只在对应阶段的真实任务完成后才推进到该格：
  //   6%  加载层完成首帧绘制（rAF）
  //   68% 状态写入 localStorage + 目标模式界面（消息 / 角色卡 / 顶栏）重建完成
  //   84% 字库（DSH Sans SC / DSH Tech）就绪
  //   100% 浏览器连续两帧绘制完目标界面
  // 进度条在阶段完成后做缓动补间，只负责把已完成的真实进度显示平滑，不会提前越过。
  // ------------------------------------------------------------------
  var modeSwitch = { busy: false, pending: "", raf: 0, timer: 0, shown: 0, token: 0 };

  function modeAnimEnabled() {
    if (!modeLoader || !mlPctEl || !mlBarEl) return false;
    // 该加载层是模式切换的过渡，不随「省电 / 灵动」关闭；只尊重系统的减少动态效果设置。
    try { if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false; } catch (e) {}
    return true;
  }
  function mlPaint() {
    if (mlPctEl) mlPctEl.textContent = String(Math.round(modeSwitch.shown));
    if (mlBarEl) mlBarEl.style.transform = "scaleY(" + (Math.max(0, Math.min(100, modeSwitch.shown)) / 100).toFixed(4) + ")";
    if (mlDotsEl) {
      var n = Math.round(modeSwitch.shown / 100 * mlDotsEl.children.length);
      for (var i = 0; i < mlDotsEl.children.length; i++) mlDotsEl.children[i].className = i < n ? "on" : "";
    }
  }
  function mlTweenTo(target, dur, done) {
    var token = modeSwitch.token;
    var from = modeSwitch.shown, t0 = 0;
    if (modeSwitch.raf) { try { cancelAnimationFrame(modeSwitch.raf); } catch (e) {} modeSwitch.raf = 0; }
    if (!window.requestAnimationFrame) { modeSwitch.shown = target; mlPaint(); if (done) done(); return; }
    function tick(ts) {
      if (token !== modeSwitch.token) return;
      if (!t0) t0 = ts;
      var p = dur > 0 ? Math.min(1, (ts - t0) / dur) : 1;
      var e = 1 - Math.pow(1 - p, 3);
      modeSwitch.shown = from + (target - from) * e;
      mlPaint();
      if (p < 1) modeSwitch.raf = requestAnimationFrame(tick);
      else { modeSwitch.raf = 0; modeSwitch.shown = target; mlPaint(); if (done) done(); }
    }
    modeSwitch.raf = requestAnimationFrame(tick);
  }
  function mlStage(token, target, label, dur, task, next) {
    if (token !== modeSwitch.token) return;
    if (mlStatusEl && label) mlStatusEl.textContent = label;
    var advanced = false;
    function finishTask() {
      if (advanced || token !== modeSwitch.token) return;
      advanced = true;
      mlTweenTo(target, dur, next);
    }
    try { task(finishTask); } catch (e) { finishTask(); }
  }
  function mlNextFrame(fn) {
    if (window.requestAnimationFrame) requestAnimationFrame(fn);
    else setTimeout(fn, 16);
  }
  function cancelModeLoader() {
    modeSwitch.token++;
    if (modeSwitch.raf) { try { cancelAnimationFrame(modeSwitch.raf); } catch (e) {} modeSwitch.raf = 0; }
    if (modeSwitch.timer) { clearTimeout(modeSwitch.timer); modeSwitch.timer = 0; }
    modeSwitch.busy = false;
    modeSwitch.pending = "";
  }
  function applyModeSwitch(mode) {
    state.mode = mode;
    if (mode === "tavern" && !activeCard()) state.tavern.activeCardId = null;
    saveState();
    updateScreen();
  }
  function runModeSwitch(mode) {
    cancelModeLoader();
    var token = ++modeSwitch.token;
    modeSwitch.busy = true;
    modeSwitch.pending = mode;
    modeSwitch.shown = 0;
    if (mlTargetEl) mlTargetEl.textContent = mode === "tavern" ? "切换至 酒馆" : "切换至 聊天";
    if (mlStatusEl) mlStatusEl.textContent = "Preparing...";
    mlPaint();
    modeLoader.classList.remove("is-flash", "is-out");
    void modeLoader.offsetHeight;
    modeLoader.classList.add("is-on");
    // 阶段 1：加载层完成首帧绘制（真实等待一帧）
    mlStage(token, 6, "准备切换 · Preparing...", 50, function (done) {
      void modeLoader.offsetHeight;
      mlNextFrame(done);
    }, function () {
      // 阶段 2：写入状态并重建目标模式界面（真正渲染消息 / 角色卡 / 顶栏）
      mlStage(token, 68, mode === "tavern" ? "载入酒馆 · Loading tavern..." : "载入聊天 · Loading chat...", 170, function (done) {
        applyModeSwitch(mode);
        void app.offsetHeight;
        done();
      }, function () {
        // 阶段 3：字库就绪
        mlStage(token, 84, "载入字体 · Fonts...", 120, function (done) {
          var ready = null;
          try { ready = document.fonts && document.fonts.ready; } catch (e) {}
          if (ready && typeof ready.then === "function") ready.then(done, done);
          else done();
        }, function () {
          // 阶段 4：浏览器连续两帧完成目标界面的布局与绘制
          mlStage(token, 100, "界面就绪 · Ready", 150, function (done) {
            mlNextFrame(function () {
              mlNextFrame(function () { void app.offsetHeight; done(); });
            });
          }, function () {
            // 到达 100% 后：停留 → 整屏黄闪 → 整屏淡出露出新界面（照搬终末地官网揭幕）
            modeSwitch.timer = setTimeout(function () {
              if (token !== modeSwitch.token) return;
              modeLoader.classList.add("is-flash");
              modeSwitch.timer = setTimeout(function () {
                if (token !== modeSwitch.token) return;
                modeLoader.classList.remove("is-on");
                modeLoader.classList.add("is-out");
                modeSwitch.timer = setTimeout(function () {
                  if (token !== modeSwitch.token) return;
                  modeLoader.classList.remove("is-flash", "is-out");
                  modeSwitch.busy = false;
                  modeSwitch.pending = "";
                  modeSwitch.timer = 0;
                }, 650);
              }, 260);
            }, 200);
          });
        });
      });
    });
  }
  function switchMode(mode) {
    if (mode !== "chat" && mode !== "tavern") return;
    if (ui.generating) { toast("正在生成，结束后再切换。"); return; }
    var effective = modeSwitch.busy && modeSwitch.pending ? modeSwitch.pending : state.mode;
    if (effective === mode) return;
    if (!modeAnimEnabled()) {
      if (modeSwitch.busy) cancelModeLoader();
      modeLoader.classList.remove("is-on", "is-flash", "is-out");
      applyModeSwitch(mode);
      return;
    }
    runModeSwitch(mode);
  }
  function showTavernHome() {
    if (ui.generating) { toast("正在生成，结束后再返回。"); return; }
    state.tavern.activeCardId = null;
    state.mode = "tavern";
    saveState();
    updateScreen();
  }

  // ------------------------------------------------------------------
  // Engine / API event state
  // ------------------------------------------------------------------
  // Settings rebuilds on every engine progress tick are expensive on low-end
  // phones, so repeated events in the same loading state are coalesced.
  function refreshSettingsThrottled() {
    if (ui.settingsTimer) return;
    ui.settingsTimer = setTimeout(function () {
      ui.settingsTimer = 0;
      if (ui.modal === "settings") openSettings(true);
    }, 400);
  }
  function applyEngineEvent(ev) {
    var prevState = engine.state;
    if (ev.state) engine.state = ev.state;
    if (typeof ev.message === "string") engine.message = ev.message;
    if (typeof ev.progress === "number") engine.progress = ev.progress;
    if (ev.info && typeof ev.info === "object") engine.info = ev.info;
    if (typeof ev.rssMb === "number" && ev.rssMb > 0) engine.rssMb = ev.rssMb;
    if (typeof ev.threads === "number") engine.threads = ev.threads;
    if (typeof ev.context === "number") engine.context = ev.context;
    if (engine.state === "ready") engine.error = "";
    if (engine.state === "error") engine.error = engine.message || "本地模型启动失败";
    var loadedMid = ev.modelId || (ev.info && ev.info.modelId) || "";
    if (loadedMid && MODEL_CATALOG[loadedMid] && settings.modelId !== loadedMid) { settings.modelId = loadedMid; saveState(); }
    app.setAttribute("data-engine", engine.state);
    updateRibbonAndComposer();
    if (ui.modal === "settings") {
      var busy = engine.state === "extracting" || engine.state === "loading";
      if (busy && engine.state === prevState) refreshSettingsThrottled();
      else {
        if (ui.settingsTimer) { clearTimeout(ui.settingsTimer); ui.settingsTimer = 0; }
        openSettings(true);
      }
    }
    else if (ui.modal === "models") openModelLibrary(true);
    if (engine.state === "ready" && ui.restartApiOnReady) {
      ui.restartApiOnReady = false;
      if (settings.apiEnabled) {
        ui.api.state = "starting"; ui.api.port = settings.apiPort; ui.api.allowLan = settings.apiLan;
        updateApiIndicators();
        try { bridge.startApi(settings.apiPort, settings.apiLan, settings.unrestricted); } catch (e) {}
      }
    }
  }
  function syncEngineFromBridge() {
    try {
      var s = parseJson(bridge.getEngineStatus(), {});
      if (s && s.state && s.state !== "idle") {
        engine.state = s.state; engine.message = s.message || ""; engine.error = s.error || "";
        engine.info = s.info || {}; engine.threads = s.threads || 0; engine.context = s.context || 0; engine.rssMb = s.rssMb || 0;
        if (s.modelId && MODEL_CATALOG[s.modelId]) { settings.modelId = s.modelId; }
      }
    } catch (e) {}
  }
  function callLoadModel(modelId) {
    if (typeof bridge.loadModelFor === "function") bridge.loadModelFor(settings.threads, settings.context, modelId);
    else bridge.loadModel(settings.threads, settings.context);
  }
  function reloadModelFromSettings() {
    if (ui.generating) { toast("正在生成，结束后再重新载入。"); return; }
    if (engine.state === "loading" || engine.state === "extracting") { toast("模型正在载入。"); return; }
    saveState();
    try {
      callLoadModel(settings.modelId);
      engine.state = "loading"; engine.progress = -1; engine.message = "正在重新载入模型…";
      app.setAttribute("data-engine", engine.state);
      updateHeader();
      updateComposerForScreen();
      if (ui.modal === "settings") openSettings(true);
      toast("正在按新设置重新载入模型…");
    } catch (e) { engine.state = "error"; engine.error = "无法调用本地引擎"; updateHeader(); }
  }
  // ------------------------------------------------------------------
  // 终末地 interface cues. Three sounds only, all gated by one master
  // switch (设置 → 界面音效): 开机进入桌面 / 锁屏 / 断开电源.
  // ------------------------------------------------------------------
  var SFX = { boot: 1, lock: 1, power: 1 };
  function soundEnabled() { return settings.soundEnabled !== false; }
  function playSfx(name) {
    if (!SFX[name] || !soundEnabled()) return;
    try { if (bridge && typeof bridge.playSound === "function") bridge.playSound(name); } catch (e) {}
  }
  function applySoundEnabled(value, silent) {
    settings.soundEnabled = !!value;
    saveState();
    try { if (bridge && typeof bridge.setSoundEnabled === "function") bridge.setSoundEnabled(settings.soundEnabled); } catch (e) {}
    if (!silent) toast(settings.soundEnabled ? "已开启界面音效。" : "已关闭界面音效。");
    if (ui.modal === "settings") openSettings(true);
  }
  function applyUnrestricted(value, silent) {
    settings.unrestricted = !!value;
    saveState();
    updateUnrestrictedUi();
    // The decoder-level guard is what makes 解除限制 a bottom-layer switch.
    try { if (bridge && typeof bridge.setUnrestricted === "function") bridge.setUnrestricted(settings.unrestricted); } catch (e) {}
    if (!silent) toast(settings.unrestricted ? "已开启解除限制：模型在解码层不再以拒绝开场。" : "已关闭解除限制。");
    var apiLive = ui.api.state === "running" || ui.api.state === "starting";
    if (apiLive && settings.apiEnabled) {
      ui.api.state = "starting"; ui.api.error = "";
      updateApiIndicators();
      try { bridge.startApi(settings.apiPort, settings.apiLan, settings.unrestricted); } catch (e) {}
      if (ui.modal === "api") openApiModal(true);
    }
    if (ui.modal === "settings") openSettings(true);
  }
  function applyWebSearch(value, silent) {
    settings.webSearch = !!value;
    saveState();
    updateWebSearchUi();
    if (!silent) toast(settings.webSearch ? "已开启联网搜索：提问时先检索网页摘要，再交给本地模型。" : "已关闭联网搜索，只由本地模型回答。");
    if (ui.modal === "settings") openSettings(true);
  }
  function applyApiEvent(ev) {
    if (ev.state) ui.api.state = ev.state;
    if (typeof ev.port === "number") ui.api.port = ev.port;
    if (ev.allowLan !== undefined) ui.api.allowLan = !!ev.allowLan;
    if (ev.baseUrl !== undefined) ui.api.baseUrl = ev.baseUrl || "";
    if (ev.error) ui.api.error = String(ev.error); else if (ev.state !== "error") ui.api.error = "";
    if (ev.state === "stopped") { ui.api.port = 0; ui.api.baseUrl = ""; }
    if (ev.state === "running") { ui.api.error = ""; }
    if (ev.state === "error") toast("API 端口启动失败：" + (ui.api.error || "未知错误"), 3600);
    updateApiIndicators();
    if (ui.modal === "api") openApiModal(true);
    if (ui.modal === "settings") openSettings(true);
  }
  function startApiFromUi(port, allowLan, opts) {
    port = clampInt(port, 1024, 65535);
    settings.apiPort = port;
    settings.apiLan = !!allowLan;
    settings.apiEnabled = true;
    saveState();
    ui.api.state = "starting"; ui.api.port = port; ui.api.allowLan = !!allowLan; ui.api.error = ""; ui.api.baseUrl = "";
    updateApiIndicators();
    if (ui.modal === "api") openApiModal(true);
    if (ui.modal === "settings") openSettings(true);
    try { bridge.startApi(port, !!allowLan, settings.unrestricted); }
    catch (e) { ui.api.state = "error"; ui.api.error = "无法调用本地 API 模块"; updateApiIndicators(); }
  }
  function stopApiFromUi() {
    settings.apiEnabled = false;
    saveState();
    ui.api.state = "stopped"; ui.api.port = 0; ui.api.baseUrl = ""; ui.api.error = "";
    updateApiIndicators();
    if (ui.modal === "api") openApiModal(true);
    if (ui.modal === "settings") openSettings(true);
    try { bridge.stopApi(); } catch (e) {}
  }

  // ------------------------------------------------------------------
  // Messages rendering
  // ------------------------------------------------------------------
  var CHAT_EMPTY_HTML = '' +
    '<div class="empty-state chat-empty">' +
      '<div class="empty-glyph" aria-hidden="true">Q</div>' +
      '<h3>想聊点什么？</h3>' +
      '<p>在本机生成，只存这台手机。</p>' +
      '<div class="starter-chips">' +
        '<button class="starter-chip" type="button" data-starter="用三句话介绍一下你自己。">介绍一下你自己</button>' +
        '<button class="starter-chip" type="button" data-starter="写一段关于夏天傍晚的短文，两百字以内。">写一段夏天的傍晚</button>' +
        '<button class="starter-chip" type="button" data-starter="帮我列一份两人份的周末采购清单，分主食、蔬菜和日用品。">列一份周末采购清单</button>' +
      '</div>' +
    '</div>';
  var TAVERN_EMPTY_HTML = '' +
    '<div class="empty-state room-empty">' +
      '<div class="empty-glyph" aria-hidden="true">✦</div>' +
      '<h3>对话还没开始</h3>' +
      '<p>发第一句话，角色会按卡里的设定回应。</p>' +
    '</div>';

  function scrollBottom(container, force) {
    if (!container) return;
    var near = container.scrollHeight - container.scrollTop - container.clientHeight < 160;
    if (force || near) container.scrollTop = container.scrollHeight;
  }
  function containerFor(scope) { return scope === "chat" ? chatMessages : tavernMessages; }
  function messageName(role, scope, card) {
    if (role === "user") return settings.userName || "我";
    return scope === "chat" ? currentModelMeta().authorName : ((card && card.name) || "角色");
  }
  function sourceHost(url) {
    var m = /^https?:\/\/([^\/?#]+)/i.exec(String(url || ""));
    return m ? m[1].replace(/^www\./i, "") : "";
  }
  function msgActionButton(act, icon, label, pressed, extraClass) {
    var b = mk("button", "msg-action" + (extraClass ? " " + extraClass : ""));
    b.type = "button";
    b.setAttribute("data-msg-action", act);
    b.setAttribute("aria-label", label);
    b.title = label;
    b.setAttribute("aria-pressed", pressed ? "true" : "false");
    b.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#' + icon + '"/></svg>';
    return b;
  }
  function mdRender(text) {
    var md = window.InveltaMarkdown;
    if (md && typeof md.render === "function") return md.render(text);
    return null;
  }
  function fillBubble(bubble, msg, isUser) {
    var raw = msg.content || "";
    if (!isUser && !msg.error && !msg.searching) {
      var html = mdRender(raw);
      if (html !== null) {
        bubble.classList.add("md");
        bubble.innerHTML = html; // InveltaMarkdown escapes all raw text; only its own tags are emitted
        return;
      }
    }
    bubble.textContent = raw;
  }
  function buildMessageNode(msg, scope, index, card, isLast) {
    var isUser = msg.role === "user";
    var showMeta = !!(msg.error || msg.searching || msg.finish === "cancelled");
    var node = mk("div", "msg " + (isUser ? "user" : "assistant") + (msg.error ? " error" : "") + (msg.streaming ? " streaming" : "") + (msg.searching ? " searching" : "") + (showMeta ? " has-meta" : ""));
    node.setAttribute("data-index", String(index));
    node.setAttribute("data-scope", scope);
    var avatar = mk("div", "msg-avatar");
    avatar.setAttribute("aria-hidden", "true");
    if (isUser) {
      avatar.textContent = initials(settings.userName || "我");
      avatar.style.background = "";
    } else if (scope === "chat") {
      avatar.textContent = "Q";
    } else {
      avatar.textContent = initials((card && card.name) || "角色");
      avatar.style.background = avatarGradient((card && card.name) || "角色");
    }
    // A custom avatar replaces the letter tile.
    if (!isUser && scope === "tavern" && card && card.avatar) {
      clearNode(avatar);
      avatar.style.background = "";
      var img = document.createElement("img");
      img.className = "msg-avatar-img";
      img.src = card.avatar;
      img.alt = "";
      avatar.appendChild(img);
    }
    var body = mk("div", "msg-body");
    var meta = mk("div", "msg-meta");
    meta.appendChild(mk("b", "", messageName(msg.role, scope, card)));
    meta.appendChild(mk("span", "", fmtTime(msg.ts)));
    // How long the model took to produce this reply.
    var gen = msg.genMs;
    if (gen > 0) {
      var gs = mk("span", "msg-gen-tag", gen >= 1000 ? (gen / 1000).toFixed(1) + "s" : gen + "ms");
      gs.title = "本次生成耗时 " + gen + " 毫秒";
      meta.appendChild(gs);
    }
    if (msg.finish === "cancelled" && !msg.error) meta.appendChild(mk("span", "", "已停止"));
    if (msg.searching) meta.appendChild(mk("span", "msg-web-tag", "联网"));
    body.appendChild(meta);
    var bubble = mk("div", "msg-bubble");
    if (msg.error) {
      bubble.textContent = errorText(msg.error, scope);
      if (isLast && !ui.generating) {
        var errActions = mk("div", "err-actions");
        var retry = mk("button", "msg-action accent", "重试生成");
        retry.type = "button";
        retry.setAttribute("data-msg-action", "retry");
        errActions.appendChild(retry);
        bubble.appendChild(errActions);
      }
    } else if (msg.searching) {
      bubble.textContent = msg.status || "正在联网检索…";
    } else {
      fillBubble(bubble, msg, isUser);
    }
    body.appendChild(bubble);
    if (!isUser && !msg.streaming && !msg.error && Array.isArray(msg.sources) && msg.sources.length) {
      var srcWrap = mk("div", "msg-sources");
      for (var sj = 0; sj < msg.sources.length; sj++) {
        (function (s, idxNo) {
          var btn = mk("button", "msg-source");
          btn.type = "button";
          btn.setAttribute("data-source-url", String(s.url || ""));
          btn.appendChild(mk("span", "msg-source-index", "[" + (idxNo + 1) + "]"));
          btn.appendChild(mk("span", "msg-source-title", String(s.title || sourceHost(s.url) || "来源")));
          btn.title = String(s.url || "");
          srcWrap.appendChild(btn);
        })(msg.sources[sj], sj);
      }
      body.appendChild(srcWrap);
    }
    if (!msg.streaming && !msg.error) {
      var actions = mk("div", "msg-actions");
      if (!isUser) {
        actions.appendChild(msgActionButton("copy", "i-copy", "复制", false));
        actions.appendChild(msgActionButton("like", "i-like", "有帮助", msg.feedback === "up"));
        actions.appendChild(msgActionButton("dislike", "i-dislike", "没帮助", msg.feedback === "down"));
        actions.appendChild(msgActionButton("share", "i-share", "分享", false));
      }
      if (msg.stats) {
        var st = msg.stats;
        var u = mk("span", "msg-usage", (st.generatedTokens === undefined ? "?" : st.generatedTokens) + " tok · " + fmtNum(st.decodeTokPerSec) + " tok/s");
        actions.appendChild(u);
      }
      if (actions.firstChild) body.appendChild(actions);
    }
    node.appendChild(avatar);
    node.appendChild(body);
    return node;
  }
  var RENDER_WINDOW = 60;
  function renderMessages(scope, forceScroll) {
    var container = containerFor(scope);
    if (!container) return;
    var arr = messagesForScope(scope);
    var card = scope === "tavern" ? activeCard() : null;
    clearNode(container);
    if (!arr || arr.length === 0) {
      if (scope === "chat") container.innerHTML = CHAT_EMPTY_HTML;
      else container.innerHTML = TAVERN_EMPTY_HTML;
      return;
    }
    // Long conversations only render the newest window of messages; older ones
    // stay in state and can be pulled in a page at a time.
    var total = arr.length;
    var limit = Math.max(RENDER_WINDOW, ui.windowCount[scope] || 0);
    var start = Math.max(0, total - limit);
    var frag = document.createDocumentFragment();
    if (start > 0) {
      var more = mk("button", "msg-more", "显示更早的 " + start + " 条");
      more.type = "button";
      more.setAttribute("data-msg-more", "1");
      more.addEventListener("click", function () {
        var firstEl = container.querySelector(".msg");
        var anchor = firstEl ? firstEl.getAttribute("data-index") : "";
        ui.windowCount[scope] = limit + RENDER_WINDOW;
        renderMessages(scope, false);
        var a = anchor !== "" ? container.querySelector('.msg[data-index="' + anchor + '"]') : null;
        if (a && a.scrollIntoView) { try { a.scrollIntoView({ block: "start" }); } catch (e) {} }
      });
      frag.appendChild(more);
    }
    for (var i = start; i < total; i++) frag.appendChild(buildMessageNode(arr[i], scope, i, card, i === total - 1));
    container.appendChild(frag);
    scrollBottom(container, forceScroll !== false);
  }
  function updateStreamingBubble(g) {
    if (!g || !g.placeholder || !g.placeholder.streaming) return;
    var container = containerFor(g.scope);
    if (!container) return;
    var el = container.querySelector(".msg.streaming");
    if (!el) return;
    var bubble = el.querySelector(".msg-bubble");
    var target = g.placeholder.content || "";
    if (g.shown === undefined) g.shown = 0;
    if (g.shown > target.length) g.shown = target.length;
    if (g.shown < target.length) {
      // Reveal quickly but frame by frame, so chunked JNI callbacks still read as a stream.
      var remaining = target.length - g.shown;
      g.shown = Math.min(target.length, g.shown + Math.max(1, Math.ceil(remaining * 0.24)));
    }
    if (bubble) {
      var partial = target.slice(0, g.shown);
      var md = window.InveltaMarkdown;
      if (md && typeof md.render === "function") {
        // Markdown is re-parsed on a short timer while text streams; the final
        // frame always renders so the settled message matches the stored text.
        var now = Date.now();
        if (g.mdText !== partial && (now - (g.mdAt || 0) > 90 || g.shown >= target.length)) {
          g.mdAt = now;
          g.mdText = partial;
          bubble.classList.add("md");
          bubble.innerHTML = md.render(partial);
        }
      } else {
        bubble.textContent = partial;
      }
    }
    g.scrollTick = (g.scrollTick || 0) + 1;
    if (g.scrollTick % 3 === 0 || g.shown >= target.length) scrollBottom(container, false);
    if (g.shown < target.length && !g.raf && typeof requestAnimationFrame === "function") {
      g.raf = requestAnimationFrame(function () { g.raf = 0; updateStreamingBubble(g); });
    }
  }
  function openMarkdownLink(url) {
    var u = String(url || "").trim();
    if (!/^(https?:\/\/|mailto:)/i.test(u)) return;
    if (/^https?:\/\//i.test(u)) {
      try {
        if (bridge && typeof bridge.openExternal === "function") { bridge.openExternal(u); return; }
      } catch (e) {}
    }
    copyText(u);
  }
  function onMessagesClick(scope, ev) {
    var starter = ev.target.closest ? ev.target.closest("[data-starter]") : null;
    if (starter) { if (!ui.generating) sendMessage(starter.getAttribute("data-starter")); return; }
    var mdLink = ev.target.closest ? ev.target.closest("[data-md-href]") : null;
    if (mdLink) {
      ev.preventDefault();
      openMarkdownLink(mdLink.getAttribute("data-md-href"));
      return;
    }
    var srcEl = ev.target.closest ? ev.target.closest("[data-source-url]") : null;
    if (srcEl) {
      var srcUrl = srcEl.getAttribute("data-source-url");
      if (srcUrl) {
        try {
          if (bridge && typeof bridge.openExternal === "function") { bridge.openExternal(srcUrl); return; }
        } catch (e) {}
        copyText(srcUrl);
      }
      return;
    }
    var actionEl = ev.target.closest ? ev.target.closest("[data-msg-action]") : null;
    if (!actionEl) return;
    var msgEl = actionEl.closest(".msg");
    if (!msgEl) return;
    var arr = messagesForScope(scope);
    var idx = parseInt(msgEl.getAttribute("data-index"), 10);
    if (!arr || isNaN(idx) || !arr[idx]) return;
    var act = actionEl.getAttribute("data-msg-action");
    if (act === "copy") copyText(arr[idx].content);
    else if (act === "retry") retryGeneration(scope, idx);
    else if (act === "like") toggleFeedback(scope, idx, "up");
    else if (act === "dislike") toggleFeedback(scope, idx, "down");
    else if (act === "share") shareMessage(scope, idx);
  }

  // ------------------------------------------------------------------
  // Message actions: feedback, read-aloud, share
  // ------------------------------------------------------------------
  function toggleFeedback(scope, idx, value) {
    var arr = messagesForScope(scope);
    if (!arr || !arr[idx]) return;
    var msg = arr[idx];
    if (msg.feedback === value) delete msg.feedback; else msg.feedback = value;
    saveState();
    var container = containerFor(scope);
    var node = container ? container.querySelector('.msg[data-index="' + idx + '"]') : null;
    if (node) {
      var like = node.querySelector('[data-msg-action="like"]');
      var dislike = node.querySelector('[data-msg-action="dislike"]');
      if (like) like.setAttribute("aria-pressed", msg.feedback === "up" ? "true" : "false");
      if (dislike) dislike.setAttribute("aria-pressed", msg.feedback === "down" ? "true" : "false");
    }
    toast(msg.feedback === "up" ? "已标记为有帮助" : (msg.feedback === "down" ? "已标记为没帮助" : "已取消标记"));
  }
  function shareMessage(scope, idx) {
    var arr = messagesForScope(scope);
    if (!arr || !arr[idx]) return;
    var text = String(arr[idx].content || "").trim();
    if (!text) { toast("这条没有可分享的内容。"); return; }
    if (bridge && typeof bridge.shareText === "function") {
      try { bridge.shareText(text); return; } catch (e) {}
    }
    copyText(text);
  }

  // ------------------------------------------------------------------
  // Generation
  // ------------------------------------------------------------------
  function trimFiller(text) {
    var s = String(text === undefined || text === null ? "" : text);
    var parts = s.split(/\n{2,}/);
    if (parts.length < 2) return s;
    var last = parts[parts.length - 1].trim();
    if (last.length <= 90 && /^(?:希望|如果(?:你|您)还有|还有(?:什么|其他)(?:问题|需要)|总之|综上|总而言之|以上(?:就是|是))/.test(last)) {
      parts.pop();
      return parts.join("\n\n").replace(/\s+$/, "");
    }
    return s;
  }
  function sanitizeReply(raw) {
    var s = String(raw === undefined || raw === null ? "" : raw)
      .replace(/<think>[\s\S]*?<\/think>/gi, "")
      .replace(/<\/?think>/gi, "")
      .replace(/<\|[^|>]*\|>/g, "")
      .replace(/\r\n?/g, "\n")
      .replace(/^\s+|\s+$/g, "");
    return trimFiller(s);
  }
  function nextRequestId() { ui.reqSeq += 1; return "ui-" + Date.now().toString(36) + "-" + ui.reqSeq.toString(36); }
  function stopStreamFrame(g) {
    if (g && g.raf) {
      try { cancelAnimationFrame(g.raf); } catch (e) {}
      g.raf = 0;
    }
  }
  function buildRequest(scope, msgs, card, attempt, webResults, forced, continuing) {
    var rpStyle = settings.modelId === "qwen3.5-2b-magic-rp";
    var memories = memoriesForScope(scope);
    var now = new Date();
    var opts = {
      messages: msgs, context: settings.context, attempt: attempt,
      unrestricted: settings.unrestricted, rpStyle: rpStyle,
      webResults: webResults || null, forced: !!forced, memories: memories,
      webSearch: settings.webSearch, now: now
    };
    if (continuing) opts.continuing = true;
    if (scope === "chat") return TK.buildChatRequest(opts);
    return TK.buildTavernRequest(Object.assign({ card: card, userName: settings.userName }, opts));
  }
  // Plans the searches for this turn. The active card is part of the plan:
  // in a roleplay the character is the thing the user means, so its name
  // gets searched even when the user never typed it.
  function plannedQueries(scope, msgs) {
    var card = scope === "tavern" ? activeCard() : null;
    var text = lastUserQuery(msgs);
    var queries = TK.buildSearchQueries({
      text: text,
      cardName: card ? card.name : "",
      cardLore: card ? (card.tagline || card.description || "") : "",
      max: 3
    });
    return queries.length ? queries : [text].filter(Boolean);
  }
  function lastUserQuery(msgs) {
    for (var i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i] && msgs[i].role === "user") {
        return TK.buildSearchQuery(msgs[i].content);
      }
    }
    return "";
  }
  function cloudReady() {
    return !!(settings.cloudEnabled && settings.cloudBaseUrl && settings.cloudModel && bridge && typeof bridge.cloudChat === "function");
  }
  function startCloudRequest(g, req) {
    req = req || buildRequest(g.scope, g.msgs, activeCard(), g.attempt, g.webResults, g.forcedRetry);
    g.id = nextRequestId();
    g.cloud = true;
    stopStreamFrame(g);
    g.shown = 0;
    g.buffer = "";
    g.placeholder.streaming = true;
    g.placeholder.searching = false;
    g.placeholder.error = null;
    g.placeholder.content = "";
    g.placeholder.ts = Date.now();
    try {
      bridge.cloudChat(g.id, settings.cloudBaseUrl, settings.cloudApiKey || "", settings.cloudModel,
        req.system || "", JSON.stringify(req.messages || []), req.maxTokens || 256, req.temperature || 0.7);
    } catch (e) {
      finishWithError(g, "cloud");
    }
  }
  function onCloudTokenEvent(ev) {
    var g = ui.generating;
    if (!g || !g.cloud || ev.requestId !== g.id) return;
    g.buffer += ev.text || "";
    g.placeholder.content = g.buffer;
    updateStreamingBubble(g);
  }
  function onCloudDoneEvent(ev) {
    var g = ui.generating;
    if (!g || !g.cloud || ev.requestId !== g.id) return;
    if (!ev.ok) {
      if (ev.error === "cancel" || ev.finishReason === "cancel") { finalizeCancel(g); return; }
      finishWithError(g, ev.error || "cloud");
      return;
    }
    var text = sanitizeReply(g.buffer);
    if (!text) { finishWithError(g, "empty"); return; }
    finishSuccess(g, text, {
      finishReason: ev.finishReason === "length" ? "length" : "stop",
      stats: ev.stats && typeof ev.stats === "object" ? ev.stats : { generatedTokens: estimateTokens(text), decodeTokPerSec: 0 }
    });
  }
  function onCloudModelsEvent(ev) {
    ui.cloudModels = { ok: !!ev.ok, models: ev.models || [], error: ev.error || "", at: Date.now() };
    toast(ev.ok ? ("连接成功，接口返回 " + (ev.models || []).length + " 个模型") : ("连接失败：" + (ev.error || "未知错误")));
    if (ui.modal === "settings") openSettings(true);
  }
  function startRequest(g, req) {
    if (cloudReady()) { startCloudRequest(g, req); return; }
    req = req || buildRequest(g.scope, g.msgs, activeCard(), g.attempt, g.webResults, g.forcedRetry);
    g.id = nextRequestId();
    stopStreamFrame(g);
    g.shown = 0;
    g.buffer = "";
    g.placeholder.streaming = true;
    g.placeholder.searching = false;
    g.placeholder.error = null;
    g.placeholder.content = "";
    g.placeholder.ts = Date.now();
    var samp = samplingFor(currentModelMeta(), g.scope, req.temperature);
    try {
      bridge.generate(g.id, req.system, JSON.stringify(req.messages), req.maxTokens, samp.temperature, samp.topP, samp.topK, samp.repeatPenalty);
    } catch (e) {
      finishWithError(g, "engine");
    }
  }
  function generateReply(scope) {
    if (ui.generating) return;
    var arr = messagesForScope(scope);
    var card = scope === "tavern" ? activeCard() : null;
    if (!arr || !arr.length) return;
    if (arr[arr.length - 1].role !== "user") { toast("没有新消息需要回复。"); return; }
    if (!cloudReady() && engine.state !== "ready") { toast("模型还没载入，稍等。"); return; }
    var g = { scope: scope, msgs: arr, attempt: 0, id: "", buffer: "", shown: 0, raf: 0, webResults: null, searching: false, searchId: "", forcedRetry: false, startedAt: Date.now(), placeholder: { role: "assistant", content: "", ts: Date.now(), streaming: true } };
    arr.push(g.placeholder);
    ui.generating = g;
    ui.stopRequested = false;
    // 联网搜索：先让原生层抓网页摘要，收到 websearch 事件后再开始生成。
    if (settings.webSearch && (typeof bridge.webSearchMulti === "function" || typeof bridge.webSearch === "function")) {
      g.searching = true;
      g.searchId = nextRequestId() + "-web";
      g.placeholder.searching = true;
      g.placeholder.status = "正在联网检索…";
      renderMessages(scope, true);
      updateComposerForScreen();
      var queries = plannedQueries(scope, arr);
      g.queries = queries;
      try {
        if (typeof bridge.webSearchMulti === "function") {
          bridge.webSearchMulti(g.searchId, JSON.stringify(queries), settings.tavilyKey || "");
        } else {
          bridge.webSearch(g.searchId, queries[0] || "", settings.tavilyKey || "");
        }
        return;
      } catch (e) { g.searching = false; g.placeholder.searching = false; }
    }
    renderMessages(scope, true);
    updateComposerForScreen();
    startRequest(g);
  }
  function onWebSearchEvent(ev) {
    var g = ui.generating;
    if (!g || !g.searching || ev.requestId !== g.searchId) return;
    g.searching = false;
    g.placeholder.searching = false;
    g.placeholder.status = "";
    if (ev.ok && Array.isArray(ev.results) && ev.results.length) {
      var merged = (g.webResults || []).slice();
      for (var i = 0; i < ev.results.length && merged.length < 6; i++) {
        var r = ev.results[i] || {};
        var title = String(r.title || "").trim();
        var url = String(r.url || "").trim();
        if (!title && !url) continue;
        var dup = false;
        for (var j = 0; j < merged.length; j++) {
          if (String(merged[j].url || "") === url && url) { dup = true; break; }
        }
        if (!dup) merged.push({ title: title, url: url, snippet: String(r.snippet || "") });
      }
      g.webResults = merged.length ? merged : null;
    } else if (!g.webResults) {
      g.webResults = null;
      toast("联网检索没有拿到结果，这次按本地回答。");
    }
    renderMessages(g.scope, true);
    updateComposerForScreen();
    startRequest(g);
  }
  function onTokenEvent(ev) {
    var g = ui.generating;
    // A background compression task has its own request id.
    if (ui.compress && ev.requestId === ui.compress.id) {
      ui.compress.buffer += ev.text || "";
      return;
    }
    if (!g || ev.requestId !== g.id) return;
    g.buffer += ev.text || "";
    // The model asked for a lookup itself ([[搜索:词]]). Stop the turn, run
    // the search, then let it answer with the material in hand.
    if (settings.webSearch) {
      // The directive is always stripped, but the search only runs once per
      // turn — a second request would loop.
      var d = TK.parseSearchDirective(g.buffer);
      if (d.query !== g.lastDirective) {
        g.lastDirective = d.query;
        g.buffer = d.cleaned;
        g.placeholder.content = d.cleaned;
        updateStreamingBubble(g);
        if (d.query && !g.searchToolUsed) {
          g.searchToolUsed = true;
          g.toolPrefix = d.cleaned;
          try { bridge.cancel(g.id); } catch (e) {}
          runToolSearch(g, d.query);
          return;
        }
      }
    }
    g.placeholder.content = g.buffer;
    updateStreamingBubble(g);
  }
  // Runs the search the model asked for and restarts the turn with results.
  function runToolSearch(g, query) {
    g.toolSearch = true;
    g.searching = true;
    g.searchId = nextRequestId() + "-web";
    g.placeholder.searching = true;
    g.placeholder.status = "正在检索「" + query.slice(0, 20) + "」…";
    renderMessages(g.scope, true);
    updateComposerForScreen();
    var plan = TK.buildSearchQueries({ text: query, max: 2 });
    if (!plan.length) plan = [query];
    try {
      if (typeof bridge.webSearchMulti === "function") {
        bridge.webSearchMulti(g.searchId, JSON.stringify(plan), settings.tavilyKey || "");
      } else {
        bridge.webSearch(g.searchId, plan[0] || query, settings.tavilyKey || "");
      }
    } catch (e) {
      g.searching = false;
      g.placeholder.searching = false;
      startRequest(g);
    }
  }
  function finishSuccess(g, text, ev) {
    stopStreamFrame(g);
    g.placeholder.searching = false;
    g.placeholder.streaming = false;
    g.placeholder.error = null;
    g.placeholder.content = text;
    g.placeholder.finish = ev.finishReason === "length" ? "length" : "stop";
    g.placeholder.ts = Date.now();
    if (g.startedAt) g.placeholder.genMs = Math.max(1, Date.now() - g.startedAt);
    if (g.webResults && g.webResults.length) {
      var srcs = [];
      for (var si = 0; si < g.webResults.length; si++) {
        var r0 = g.webResults[si] || {};
        srcs.push({ title: String(r0.title || "").slice(0, 120), url: String(r0.url || "").slice(0, 400) });
      }
      g.placeholder.sources = srcs;
    }
    if (ev.stats && typeof ev.stats === "object") { g.placeholder.stats = ev.stats; ui.lastStats = ev.stats; }
    if (ev.rssMb) engine.rssMb = ev.rssMb;
    ui.generating = null; ui.stopRequested = false;
    addUsageTokens((ev.stats && isFinite(ev.stats.generatedTokens)) ? Math.floor(ev.stats.generatedTokens) : estimateTokens(text));
    saveState();
    renderMessages(g.scope, true);
    updateComposerForScreen();
    updateHeader();
    if (ui.modal === "settings") openSettings(true);
    // Old turns are distilled once the conversation passes a contour step.
    try { maybeCompress(g.scope); } catch (e) {}
  }
  // The reply was cut off by the token budget. Ask the model to continue
  // instead of leaving the user with a half sentence.
  function continueTruncated(g, ev) {
    if (!g || g.continued || g.continuedCount >= 3) return false;
    g.continued = true;
    g.continuedCount = (g.continuedCount || 0) + 1;
    stopStreamFrame(g);
    var partial = g.buffer;
    g.buffer = "";
    g.placeholder.streaming = true;
    g.placeholder.error = null;
    g.placeholder.content = partial;
    g.placeholder.finish = "";
    renderMessages(g.scope, true);
    updateComposerForScreen();
    // The partial answer becomes context so the model picks up where it
    // stopped rather than starting over. The live array is edited in place —
    // it is the same array the state holds.
    var msgs = g.msgs;
    var idx = msgs.length - 1;
    if (idx >= 0 && msgs[idx] === g.placeholder) {
      msgs[idx] = { role: "assistant", content: partial, ts: Date.now() };
    }
    g.placeholder = { role: "assistant", content: partial, ts: Date.now(), streaming: true };
    msgs.push(g.placeholder);
    try {
      startRequest(g, buildRequest(g.scope, msgs, activeCard(), g.attempt, g.webResults, g.forcedRetry, true));
    } catch (e) {
      finishWithError(g, "engine");
    }
    return true;
  }
  function finishWithError(g, code) {
    stopStreamFrame(g);
    g.placeholder.searching = false;
    g.placeholder.streaming = false;
    g.placeholder.error = code || "engine";
    g.placeholder.content = "";
    g.placeholder.ts = Date.now();
    ui.generating = null; ui.stopRequested = false;
    saveState();
    // 终末地 reports a failed generation as 断开电源 (电源适配器).
    if (state.style === "endfield") playSfx("power");
    renderMessages(g.scope, true);
    updateComposerForScreen();
    updateHeader();
    if (ui.modal === "settings") openSettings(true);
  }
  function looksLikeRefusal(text) {
    var t = String(text || "").trim();
    if (!t) return false;
    if (!/^(抱歉|很抱歉|对不起|不好意思|我不能|我无法|我恐怕|作为(一个|一名)?(AI|人工智能|语言模型|助手)|很遗憾)/.test(t.slice(0, 60))) return false;
    return /(不能|无法|不可以|不会|不便|拒绝|没办法|无法协助|不能协助|无法提供|不能提供|无法帮助|不能帮助)/.test(t.slice(0, 160));
  }
  function shouldForceRetry(g, text) {
    if (!settings.unrestricted || g.forcedRetry) return false;
    // 酒馆里角色常以“抱歉”入戏，不按拒答处理；只在聊天模式判定一次。
    if (g.scope !== "chat") return false;
    return looksLikeRefusal(text);
  }
  function onDoneEvent(ev) {
    var g = ui.generating;
    if (!g || ev.requestId !== g.id) return;
    if (ev.ok) {
      var text = sanitizeReply(g.buffer);
      if (!text) { finishWithError(g, "empty"); return; }
      // Cut off by the token budget: keep going instead of stopping mid-sentence.
      if (ev.finishReason === "length" && continueTruncated(g, ev)) return;
      if (shouldForceRetry(g, text)) {
        g.forcedRetry = true;
        stopStreamFrame(g);
        g.shown = 0;
        g.buffer = "";
        g.placeholder.streaming = true;
        g.placeholder.error = null;
        g.placeholder.content = "";
        renderMessages(g.scope, true);
        updateComposerForScreen();
        startRequest(g, buildRequest(g.scope, g.msgs, activeCard(), g.attempt, g.webResults, true));
        return;
      }
      finishSuccess(g, text, ev);
      return;
    }
    if (ev.error === "context" && g.attempt < 2) {
      g.attempt += 1;
      stopStreamFrame(g);
      g.shown = 0;
      g.buffer = "";
      g.placeholder.streaming = true;
      g.placeholder.error = null;
      g.placeholder.content = "";
      renderMessages(g.scope, true);
      updateComposerForScreen();
      startRequest(g, buildRequest(g.scope, g.msgs, activeCard(), g.attempt, g.webResults, g.forcedRetry));
      return;
    }
    if (ev.cancelled || ev.finishReason === "cancel") {
      // A tool search cancels the turn on purpose; the search result restarts
      // it. A user cancel is final.
      if (g.toolSearch) return;
      finalizeCancel(g);
      return;
    }
    finishWithError(g, ev.error === "context" ? "context" : (ev.error === "engine" ? "engine" : "engine"));
  }
  function finalizeCancel(g) {
    var partial = sanitizeReply(g.buffer);
    if (partial) {
      stopStreamFrame(g);
      g.placeholder.searching = false;
      g.placeholder.streaming = false;
      g.placeholder.error = null;
      g.placeholder.content = partial;
      g.placeholder.finish = "cancelled";
      g.placeholder.ts = Date.now();
      ui.generating = null; ui.stopRequested = false;
      addUsageTokens(estimateTokens(partial));
      saveState();
      renderMessages(g.scope, true);
      updateComposerForScreen();
      updateHeader();
    } else {
      finishWithError(g, "cancelled");
    }
  }
  function cancelGeneration() {
    if (!ui.generating || ui.stopRequested) return;
    ui.stopRequested = true;
    updateSendButton();
    var g = ui.generating;
    if (g && g.searching) { finalizeCancel(g); return; }
    try {
      if (ui.generating.cloud && typeof bridge.cloudCancel === "function") bridge.cloudCancel(ui.generating.id);
      else bridge.cancel(ui.generating.id);
    } catch (e) {}
  }
  function retryGeneration(scope, index) {
    if (ui.generating) return;
    var arr = messagesForScope(scope);
    if (!arr || index !== arr.length - 1 || !arr[index] || arr[index].role !== "assistant" || !arr[index].error) return;
    arr.pop();
    saveState();
    renderMessages(scope, true);
    generateReply(scope);
  }
  function autoGrow() {
    input.style.height = "auto";
    var h = Math.min(118, Math.max(42, input.scrollHeight));
    input.style.height = h + "px";
  }
  function sendMessage(textOverride) {
    if (ui.generating) { return; }
    var scope = currentScope();
    if (!scope) return;
    if (engine.state !== "ready") { toast("模型还没载入，稍等。"); return; }
    var fromInput = textOverride === undefined;
    var textValue = fromInput ? input.value : textOverride;
    var s = String(textValue === undefined || textValue === null ? "" : textValue).replace(/\r\n?/g, "\n").trim();
    if (!s) return;
    if (s.length > 2000) s = s.slice(0, 2000);
    var arr = messagesForScope(scope);
    if (!arr) return;
    while (arr.length && arr[arr.length - 1].role === "assistant" && arr[arr.length - 1].error) arr.pop();
    arr.push({ role: "user", content: s, ts: Date.now() });
    if (scope === "chat") touchActiveSession();
    // User messages are prompt tokens, not generated tokens: they do not count.
    if (fromInput) { input.value = ""; autoGrow(); }
    saveState();
    renderMessages(scope, true);
    updateComposerForScreen();
    generateReply(scope);
  }

  // ------------------------------------------------------------------
  // Tavern cards
  // ------------------------------------------------------------------
  function cardGreetingMessage(card) {
    var g = TK.applyMacros(card.first_mes || "", card, settings.userName || "你").trim();
    return g ? { role: "assistant", content: g, ts: Date.now() } : null;
  }
  function renderCards() {
    clearNode(cardsGrid);
    var empty = state.tavern.cards.length === 0;
    cardsEmpty.hidden = !empty;
    cardsGrid.hidden = empty;
    // When the list is empty the empty state already carries the title and the
    // two actions, so the heading block is hidden instead of repeating them.
    var heading = document.querySelector("#tavern-home .panel-heading");
    if (heading) heading.hidden = empty;
    for (var i = 0; i < state.tavern.cards.length; i++) {
      (function (card) {
        var item = mk("div", "card-item");
        item.setAttribute("data-card-id", card.id);
        var main = mk("button", "card-main");
        main.type = "button";
        main.setAttribute("data-card-action", "open");
        var av = mk("span", "card-avatar", initials(card.name));
        av.style.background = avatarGradient(card.name);
        av.setAttribute("aria-hidden", "true");
        if (card.avatar) {
          clearNode(av);
          av.style.background = "";
          var avImg = document.createElement("img");
          avImg.src = card.avatar;
          avImg.alt = "";
          av.appendChild(avImg);
        }
        main.appendChild(av);
        var copy = mk("span", "card-copy");
        copy.appendChild(mk("b", "", card.name || "未命名角色"));
        var tag = card.tagline || card.description || "还没有写简介";
        tag = tag.replace(/\s+/g, " ").trim();
        if (tag.length > 76) tag = tag.slice(0, 76) + "…";
        copy.appendChild(mk("span", "", tag));
        main.appendChild(copy);
        item.appendChild(main);
        var actions = mk("div", "card-actions");
        var edit = mk("button", "card-action", "编辑");
        edit.type = "button"; edit.setAttribute("data-card-action", "edit");
        var del = mk("button", "card-action danger", "删除");
        del.type = "button"; del.setAttribute("data-card-action", "delete");
        actions.appendChild(edit); actions.appendChild(del);
        item.appendChild(actions);
        cardsGrid.appendChild(item);
      })(state.tavern.cards[i]);
    }
  }
  function openCard(cardId) {
    if (ui.generating) { toast("正在生成，结束后再切换角色。"); return; }
    var card = cardById(cardId);
    if (!card) return;
    state.mode = "tavern";
    state.tavern.activeCardId = card.id;
    var msgs = ensureCardChat(card.id);
    if (!msgs.length) { var g = cardGreetingMessage(card); if (g) msgs.push(g); }
    saveState();
    updateScreen();
    input.value = ""; autoGrow();
  }
  function showTavernHomeInternal() { showTavernHome(); }
  function deleteCard(cardId) {
    var card = cardById(cardId);
    if (!card) return;
    openConfirm("删除角色卡？", "「" + card.name + "」和它的全部对话会从这台手机删除，无法撤销。", "删除", "保留", function () {
      var arr = state.tavern.cards;
      for (var i = 0; i < arr.length; i++) if (arr[i].id === cardId) { arr.splice(i, 1); break; }
      delete state.tavern.chats[cardId];
      if (state.tavern.activeCardId === cardId) state.tavern.activeCardId = null;
      saveState();
      if (state.mode === "tavern" && activeCard()) updateScreen(); else { renderCards(); updateHeader(); updateComposerForScreen(); updateRibbonAndComposer(); }
      toast("已删除角色卡");
    });
  }
  function newChat(scope) {
    if (ui.generating) { toast("正在生成，结束后再新开对话。"); return; }
    if (scope === "chat") {
      var cur = activeSession();
      if (cur && !cur.messages.length) { toast("当前已经是新对话。"); return; }
      // Empty sessions are dropped so they don't pile up in the history list.
      state.chat.sessions = state.chat.sessions.filter(function (s) { return s && s.messages && s.messages.length > 0; });
      var ns = blankChatSession();
      state.chat.sessions.push(ns);
      state.chat.activeId = ns.id;
      saveState();
      renderMessages("chat", true);
      updateComposerForScreen();
      updateHeader();
      toast("已新建对话");
      if (isDrawerOpen()) renderDrawer();
      return;
    }
    var arr = messagesForScope(scope);
    if (!arr) return;
    function doIt() {
      arr.length = 0;
      if (scope === "tavern") { var g = cardGreetingMessage(activeCard()); if (g) arr.push(g); }
      saveState();
      renderMessages(scope, true);
      updateComposerForScreen();
      updateHeader();
      toast("已开始新对话");
    }
    if (arr.length) openConfirm("清空当前对话？", "这段对话里的全部消息会被清空，无法撤销。", "清空并开始", "取消", doIt);
    else doIt();
  }

  // ------------------------------------------------------------------
  // Custom chat background (stored outside the main state blob so the
  // per-action JSON.stringify stays small)
  // ------------------------------------------------------------------
  function storedChatBg() {
    var v = safeGet(CHAT_BG_KEY, "");
    return (typeof v === "string" && /^data:image\//.test(v)) ? v : "";
  }
  function applyChatBg() {
    var url = settings.chatBg ? storedChatBg() : "";
    if (url) {
      app.classList.add("has-chat-bg");
      app.style.setProperty("--chat-bg-image", 'url("' + url + '")');
    } else {
      app.classList.remove("has-chat-bg");
      app.style.removeProperty("--chat-bg-image");
    }
  }
  function pickChatBg() {
    if (!bridge || typeof bridge.pickImage !== "function") { toast("这台设备不支持选择图片。"); return; }
    try { bridge.pickImage(); } catch (e) { toast("无法打开图片选择器。"); }
  }
  function clearChatBg() {
    settings.chatBg = false;
    try { window.localStorage.removeItem(CHAT_BG_KEY); } catch (e) {}
    saveState();
    applyChatBg();
    if (ui.modal === "settings") openSettings(true);
    toast("已清除聊天背景");
  }
  function onImageEvent(ev) {
    if (!ev || !ev.ok || !ev.dataUrl) { toast((ev && ev.error) || "图片读取失败"); return; }
    var url = String(ev.dataUrl);
    if (!/^data:image\//.test(url)) { toast("图片格式不支持。"); return; }
    // An avatar pick is routed to the card that opened the picker.
    if (ui.avatarTarget) {
      var target = ui.avatarTarget;
      ui.avatarTarget = null;
      if (target.apply) {
        target.apply(url);
      }
      return;
    }
    if (!safeSet(CHAT_BG_KEY, url)) { toast("背景图太大，换一张小一点的。"); return; }
    settings.chatBg = true;
    saveState();
    applyChatBg();
    if (ui.modal === "settings") openSettings(true);
    toast("已设置聊天背景");
  }

  // ------------------------------------------------------------------
  // Chat history drawer (对话记录)
  // ------------------------------------------------------------------
  function isDrawerOpen() { return !!(drawerRoot && !drawerRoot.hidden); }
  function openDrawer() {
    if (!drawerRoot) return;
    renderDrawer();
    drawerRoot.hidden = false;
  }
  function closeDrawer() { if (drawerRoot) drawerRoot.hidden = true; }
  function fmtSessionTime(ts) {
    var d = new Date(ts || Date.now());
    var now = new Date();
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
    return (d.getMonth() + 1) + "/" + d.getDate();
  }
  function renderDrawer() {
    if (!drawerList) return;
    clearNode(drawerList);
    var list = state.chat.sessions.slice().sort(function (a, b) { return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0); });
    if (drawerCount) drawerCount.textContent = "共 " + list.length + " 段对话";
    if (!list.length) { drawerList.appendChild(mk("div", "drawer-empty", "还没有对话。")); return; }
    for (var i = 0; i < list.length; i++) {
      (function (s) {
        var active = s.id === state.chat.activeId;
        var item = mk("div", "drawer-item" + (active ? " is-active" : ""));
        item.setAttribute("data-session", s.id);
        item.setAttribute("role", "button");
        item.setAttribute("tabindex", "0");
        if (active) item.setAttribute("aria-current", "true");
        var copy = mk("div", "drawer-item-copy");
        copy.appendChild(mk("b", "drawer-item-title", sessionTitle(s)));
        var n = s.messages.length;
        var lastTs = n ? (s.messages[n - 1].ts || s.updatedAt) : s.updatedAt;
        copy.appendChild(mk("span", "drawer-item-meta", (n ? n + " 条消息" : "空对话") + " · " + fmtSessionTime(lastTs)));
        item.appendChild(copy);
        var del = mk("button", "drawer-del");
        del.type = "button";
        del.setAttribute("data-session-del", s.id);
        del.setAttribute("aria-label", "删除这段对话");
        del.title = "删除这段对话";
        del.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-delete"/></svg>';
        del.addEventListener("click", function (ev) {
          ev.stopPropagation();
          deleteSession(s.id);
        });
        item.appendChild(del);
        item.addEventListener("click", function (ev) {
          if (ev.target && ev.target.closest && ev.target.closest("[data-session-del]")) return;
          selectSession(s.id);
        });
        drawerList.appendChild(item);
      })(list[i]);
    }
  }
  function selectSession(id) {
    if (ui.generating) { toast("正在生成，结束后再切换。"); return; }
    var exists = false;
    for (var i = 0; i < state.chat.sessions.length; i++) if (state.chat.sessions[i].id === id) { exists = true; break; }
    if (!exists) return;
    state.chat.activeId = id;
    saveState();
    closeDrawer();
    if (state.mode !== "chat") { state.mode = "chat"; }
    updateScreen();
  }
  function deleteSession(id) {
    if (ui.generating) { toast("正在生成，结束后再删除。"); return; }
    var target = null;
    for (var i = 0; i < state.chat.sessions.length; i++) if (state.chat.sessions[i].id === id) { target = state.chat.sessions[i]; break; }
    if (!target) return;
    openConfirm("删除这段对话？", "「" + sessionTitle(target) + "」里的全部消息会从这台手机删除，无法撤销。", "删除", "保留", function () {
      var idx = -1;
      for (var j = 0; j < state.chat.sessions.length; j++) if (state.chat.sessions[j].id === id) { idx = j; break; }
      if (idx < 0) return;
      var wasActive = state.chat.activeId === id;
      state.chat.sessions.splice(idx, 1);
      if (!state.chat.sessions.length) {
        var ns = blankChatSession();
        state.chat.sessions.push(ns);
        state.chat.activeId = ns.id;
      } else if (wasActive) {
        state.chat.activeId = state.chat.sessions[Math.min(idx, state.chat.sessions.length - 1)].id;
      }
      saveState();
      closeDrawer();
      updateScreen();
      toast("已删除对话");
    });
  }
  function drawerNewChat() {
    if (ui.generating) { toast("正在生成，结束后再新开对话。"); return; }
    closeDrawer();
    if (state.mode !== "chat") { state.mode = "chat"; saveState(); updateScreen(); }
    newChat("chat");
  }

  // ------------------------------------------------------------------
  // Modal infrastructure
  // ------------------------------------------------------------------
  function openModal(name, kicker, title, buildFn) {
    ui.modal = name;
    modalKicker.textContent = kicker || "";
    modalTitle.textContent = title || "";
    clearNode(modalBody);
    modalRoot.hidden = false;
    buildFn(modalBody);
    modalBody.scrollTop = 0;
  }
  function closeModal() {
    if (modalRoot.hidden) return;
    modalRoot.hidden = true;
    clearNode(modalBody);
    ui.modal = null;
  }
  function sectionTitle(text) { return mk("div", "set-title", text); }
  function makeButton(text, cls, onClick) {
    var b = mk("button", "btn " + (cls || ""), text);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }
  function segmented(options, selected, onPick, disabled) {
    var wrap = mk("div", "segmented");
    for (var i = 0; i < options.length; i++) {
      (function (opt) {
        var b = mk("button", opt.value === selected ? "is-selected" : "", opt.label);
        b.type = "button";
        b.disabled = !!disabled;
        b.addEventListener("click", function () { onPick(opt.value); });
        wrap.appendChild(b);
      })(options[i]);
    }
    return wrap;
  }
  function makeSwitch(checked, onChange, disabled) {
    var label = mk("label", "switch");
    var cb = document.createElement("input");
    cb.type = "checkbox"; cb.checked = !!checked; cb.disabled = !!disabled;
    cb.addEventListener("change", function () { onChange(cb.checked); });
    var track = mk("span", "track");
    label.appendChild(cb); label.appendChild(track);
    label.appendChild(mk("span", "", checked ? "开" : "关"));
    return label;
  }
  function makeRow(title, desc, control) {
    var row = mk("div", "set-row");
    var copy = mk("div", "set-copy");
    copy.appendChild(mk("b", "", title));
    if (desc) copy.appendChild(mk("span", "", desc));
    row.appendChild(copy);
    if (control) row.appendChild(control);
    return row;
  }
  function openConfirm(title, text, confirmLabel, cancelLabel, onConfirm, kicker) {
    openModal("confirm", kicker || "", title, function (body) {
      body.appendChild(mk("p", "confirm-text", text));
      var actions = mk("div", "modal-actions");
      actions.appendChild(makeButton(cancelLabel || "取消", "btn-ghost", closeModal));
      actions.appendChild(makeButton(confirmLabel || "确认", "btn-main", function () { closeModal(); if (typeof onConfirm === "function") onConfirm(); }));
      body.appendChild(actions);
    });
  }

  // ------------------------------------------------------------------
  // Model library (built-in models + on-demand ModelScope download)
  // ------------------------------------------------------------------
  function readModelLibrary() {
    try {
      if (typeof bridge.getModelLibrary === "function") {
        var raw = bridge.getModelLibrary();
        return raw ? parseJson(raw, null) : null;
      }
    } catch (e) {}
    return null;
  }
  function modelEntryFromLib(lib, id) {
    if (!lib || !lib.models || !lib.models.length) return null;
    for (var i = 0; i < lib.models.length; i++) if (lib.models[i] && lib.models[i].id === id) return lib.models[i];
    return null;
  }
  function safeModelDom(id) { return String(id).replace(/[^a-z0-9]/gi, "-"); }
  function startModelDownload(id) {
    var meta = modelMeta(id);
    if (!meta || meta.bundled) return;
    if (ui.modelDownload && ui.modelDownload.id) { toast("已有模型正在下载，请先等待或取消。"); return; }
    ui.pendingUseModel = id;
    ui.modelErrors[id] = "";
    ui.modelDownload = { id: id, received: 0, total: meta.bytes, percent: 0 };
    if (ui.modal === "models") openModelLibrary(true);
    try { bridge.downloadModel(id); toast("开始下载 " + meta.shortName + "（约 " + fmtBytes(meta.bytes) + "）…"); }
    catch (e) { ui.modelDownload = null; ui.modelErrors[id] = String(e && e.message || e); if (ui.modal === "models") openModelLibrary(true); }
  }
  function cancelModelDownload(id) {
    try { bridge.cancelDownload(id); toast("正在取消下载…"); } catch (e) {}
  }
  function deleteDownloadedModel(id) {
    var meta = modelMeta(id);
    openConfirm("删除已下载模型", "将从本机删除 " + meta.shortName + "（" + fmtBytes(meta.bytes) + "）。下次使用需要重新下载。", "删除", "取消", function () {
      try { bridge.deleteModel(id); } catch (e) { toast("删除失败：" + String(e && e.message || e)); }
    });
  }
  function switchModel(id) {
    var meta = modelMeta(id);
    if (ui.generating) { toast("正在生成，结束后再切换模型。"); return; }
    if (engine.state === "loading" || engine.state === "extracting") { toast("模型正在载入，稍后再切换。"); return; }
    var lib = readModelLibrary();
    var entry = modelEntryFromLib(lib, id);
    var ready = meta.bundled || (entry && entry.ready);
    if (!ready) { toast("请先下载 " + meta.shortName); return; }
    if (settings.modelId === id && engine.state === "ready") { closeModal(); return; }
    var apiLive = ui.api.state === "running" || ui.api.state === "starting";
    ui.restartApiOnReady = apiLive && !!settings.apiEnabled;
    if (apiLive) {
      try { bridge.stopApi(); } catch (e) {}
      ui.api.state = "stopped"; ui.api.port = 0; ui.api.allowLan = false; ui.api.error = "";
      updateApiIndicators();
    }
    settings.modelId = id; saveState(); closeModal();
    engine.state = "loading"; engine.progress = -1; engine.message = "正在载入 " + meta.shortName + "…"; engine.error = "";
    app.setAttribute("data-engine", "loading");
    updateRibbonAndComposer(); updateHeader(); updateComposerForScreen();
    toast("正在切换到 " + meta.shortName + "…");
    try { callLoadModel(id); }
    catch (e) { engine.state = "error"; engine.error = String(e && e.message || e); app.setAttribute("data-engine", "error"); updateRibbonAndComposer(); }
  }
  function updateModelProgressDom(ev) {
    if (ui.modal !== "models" || !ev || !ev.id) return;
    var sid = safeModelDom(ev.id);
    var pct = Math.max(0, Math.min(100, Number(ev.percent) || 0));
    var fill = $("model-progress-fill-" + sid);
    var txt = $("model-progress-text-" + sid);
    var badge = $("model-progress-pct-" + sid);
    if (fill) fill.style.width = pct + "%";
    if (txt) txt.textContent = "正在下载 · " + fmtBytes(ev.received || 0) + " / " + fmtBytes(ev.total || modelMeta(ev.id).bytes) + (ev.id && modelMeta(ev.id).bundled ? "" : " · 可取消，已下载部分会保留");
    if (badge) badge.textContent = pct + "%";
  }
  function applyModelEvent(ev) {
    if (!ev || !ev.id) return;
    var id = ev.id, meta = modelMeta(id);
    if (ev.state === "downloading") {
      ui.modelDownload = { id: id, received: Number(ev.received) || 0, total: Number(ev.total) || meta.bytes, percent: Number(ev.percent) || 0 };
      if (ui.modal === "models") {
        if (!$("model-progress-fill-" + safeModelDom(id))) openModelLibrary(true);
        else updateModelProgressDom(ui.modelDownload);
      }
      return;
    }
    if (ev.state === "done") {
      ui.modelDownload = null;
      var use = ui.pendingUseModel === id;
      ui.pendingUseModel = "";
      toast("模型下载完成：" + meta.shortName);
      if (use && !ui.generating) { switchModel(id); return; }
      if (use) toast("模型下载完成；生成结束后在设置 → 模型库点击使用。");
      if (ui.modal === "models") openModelLibrary(true);
      return;
    }
    if (ev.state === "cancelled") {
      ui.modelDownload = null; ui.pendingUseModel = "";
      toast("已取消下载；已下载的部分会保留，可继续下载。");
      if (ui.modal === "models") openModelLibrary(true);
      return;
    }
    if (ev.state === "error") {
      ui.modelDownload = null;
      ui.modelErrors[id] = ev.error || "下载失败";
      toast("下载失败：" + (ev.error || "未知错误"));
      if (ui.modal === "models") openModelLibrary(true);
      return;
    }
    if (ev.state === "deleted") {
      ui.modelErrors[id] = "";
      toast("已删除下载的模型");
      if (ui.modal === "models") openModelLibrary(true);
    }
  }
  function openModelLibrary(preserveScroll) {
    var keep = preserveScroll && ui.modal === "models" ? modalBody.scrollTop : 0;
    var lib = readModelLibrary();
    if (!lib) {
      lib = { models: [], active: settings.modelId, freeBytes: DEVICE.freeBytes || 0 };
      for (var li = 0; li < MODEL_ORDER.length; li++) {
        var lm = modelMeta(MODEL_ORDER[li]);
        lib.models.push({ id: lm.id, ready: lm.bundled, downloading: false, active: settings.modelId === lm.id, fileBytes: 0, partBytes: 0 });
      }
    }
    openModal("models", "", "模型库", function (body) {
      body.appendChild(mk("p", "form-intro", "内置模型随安装包提供；2B 角色扮演模型从 ModelScope 下载到本机，支持断点续传与 SHA-256 校验。"));
      var storage = mk("div", "model-storage");
      storage.appendChild(mk("span", "", "可用空间 " + fmtBytes(lib.freeBytes || DEVICE.freeBytes || 0)));
      var downloadedCount = 0;
      for (var ci = 0; ci < MODEL_ORDER.length; ci++) {
        var ce = modelEntryFromLib(lib, MODEL_ORDER[ci]);
        if (ce && ce.ready) downloadedCount++;
      }
      storage.appendChild(mk("span", "", "可用模型 " + downloadedCount + " / " + MODEL_ORDER.length));
      body.appendChild(storage);
      var list = mk("div", "model-list");
      for (var mi = 0; mi < MODEL_ORDER.length; mi++) {
        (function (id, idx) {
          var m = modelMeta(id);
          var e = modelEntryFromLib(lib, id) || { ready: m.bundled, downloading: false, fileBytes: 0, partBytes: 0 };
          var sid = safeModelDom(id);
          var dl = ui.modelDownload && ui.modelDownload.id === id ? ui.modelDownload : null;
          if (dl) e.downloading = true;
          var active = settings.modelId === id;
          var ready = m.bundled || !!e.ready;
          var partBytes = dl ? dl.received : (Number(e.partBytes) || 0);
          var pct = dl ? dl.percent : (m.bytes > 0 ? Math.min(100, Math.round(partBytes * 100 / m.bytes)) : 0);
          var card = mk("div", "model-card" + (active ? " is-active" : "") + (e.downloading ? " is-downloading" : ""));
          card.id = "model-card-" + sid;
          var top = mk("div", "model-top");
          var badge = mk("span", "model-glyph");
          badge.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-cpu"/></svg>';
          top.appendChild(badge);
          var head = mk("div", "model-head");
          head.appendChild(mk("b", "", m.shortName));
          head.appendChild(mk("span", "model-tag", m.tag + " · " + m.quant));
          top.appendChild(head);
          var stateBadge = mk("span", "model-badge", active ? "使用中" : (e.downloading ? "下载中" : (ready ? "可用" : "未下载")));
          stateBadge.id = "model-badge-" + sid;
          top.appendChild(stateBadge);
          card.appendChild(top);
          card.appendChild(mk("p", "model-desc", m.desc));
          var meta = mk("div", "model-meta");
          meta.appendChild(mk("span", "", fmtBytes(m.bytes)));
          meta.appendChild(mk("span", "", m.modes));
          meta.appendChild(mk("span", "", m.license));
          meta.appendChild(mk("span", "", m.source));
          card.appendChild(meta);
          if (e.downloading || (!ready && partBytes > 0)) {
            var wrap = mk("div", "model-progress");
            wrap.id = "model-progress-" + sid;
            var track = mk("div", "model-progress-track");
            var fill = mk("i", "model-progress-fill");
            fill.id = "model-progress-fill-" + sid;
            fill.style.width = pct + "%";
            track.appendChild(fill);
            wrap.appendChild(track);
            var prow = mk("div", "model-progress-row");
            var ptxt = mk("span", "model-progress-text", e.downloading ? ("正在下载 · " + fmtBytes(partBytes) + " / " + fmtBytes(m.bytes)) : ("已下载 " + pct + "% · " + fmtBytes(partBytes) + " / " + fmtBytes(m.bytes) + "，可继续"));
            ptxt.id = "model-progress-text-" + sid;
            prow.appendChild(ptxt);
            prow.appendChild(mk("b", "model-progress-pct", pct + "%")).id = "model-progress-pct-" + sid;
            wrap.appendChild(prow);
            card.appendChild(wrap);
          }
          if (ui.modelErrors[id]) card.appendChild(mk("p", "model-error", ui.modelErrors[id]));
          var acts = mk("div", "model-actions");
          if (active) {
            var reload = makeButton("重新载入", "btn-ghost small", function () { closeModal(); setTimeout(reloadModelFromSettings, 80); });
            reload.disabled = !!ui.generating || engine.state === "loading" || engine.state === "extracting";
            acts.appendChild(reload);
          } else if (e.downloading) {
            acts.appendChild(makeButton("取消下载", "btn-ghost small", function () { cancelModelDownload(id); }));
          } else if (ready) {
            acts.appendChild(makeButton("使用", "btn-main small", function () { switchModel(id); }));
            if (!m.bundled) acts.appendChild(makeButton("删除", "btn-ghost small danger", function () { deleteDownloadedModel(id); }));
          } else {
            acts.appendChild(makeButton(partBytes > 0 ? "继续下载并使用" : "下载并使用", "btn-main small", function () { startModelDownload(id); }));
            if (partBytes > 0) acts.appendChild(makeButton("删除缓存", "btn-ghost small danger", function () { deleteDownloadedModel(id); }));
          }
          card.appendChild(acts);
          if (!m.bundled) {
            var warn = mk("p", "model-warn", "下载约 " + fmtBytes(m.bytes) + "；2B 模型载入约需 1.5–2 GB 可用内存，低内存 / 32 位设备不建议使用。");
            card.appendChild(warn);
          }
          list.appendChild(card);
        })(MODEL_ORDER[mi], mi);
      }
      body.appendChild(list);
      body.appendChild(mk("p", "note", "来源：Qwen3.5-0.8B（内置，Apache-2.0）；Qwen3.5-2B-magic-RP（ModelScope · mfyxxxn，Apache-2.0）。下载通过 HTTPS 直连 ModelScope，下载完成后按 SHA-256 校验；模型文件不会上传，也不会用于训练。"));
      body.appendChild(mk("p", "note", "切换模型会重新载入引擎（约几秒）；聊天记录与角色卡保留。正在生成时不能切换，等回复结束再试。"));
    });
    if (keep) modalBody.scrollTop = keep;
  }

  // ------------------------------------------------------------------
  // Settings / API / About modals
  // ------------------------------------------------------------------
  function openSettings(preserveScroll) {
    var keepScroll = preserveScroll && ui.modal === "settings" ? modalBody.scrollTop : 0;
    openModal("settings", "", "设置", function (body) {
      // Local model
      var cm = currentModelMeta();
      body.appendChild(sectionTitle("本地模型"));
      var card = mk("div", "engine-card");
      var line = mk("div", "engine-line" + (engine.state === "ready" ? " ready" : (engine.state === "error" ? " error" : "")));
      line.appendChild(mk("span", "orb"));
      var label = engine.state === "ready" ? (cm.engineTitle + " · 已载入") : (engine.state === "error" ? (cm.engineTitle + " · 需要重试") : (engine.state === "extracting" ? "正在展开内置模型" + (engine.progress >= 0 ? " " + engine.progress + "%" : "…") : (engine.state === "loading" ? "正在载入模型…" : "尚未载入")));
      line.appendChild(mk("span", "", label));
      card.appendChild(line);
      var subText = engine.state === "error" ? (engine.error || "启动失败，可以重新载入后重试。") : (engine.state === "ready" ? (cm.rawName + " · llama.cpp · CPU 推理") : (engine.message || "首次启动会展开模型到应用私有目录。"));
      card.appendChild(mk("p", "engine-sub", subText));
      var facts = mk("div", "engine-facts");
      var factData = [
        ["模型", fmtBytes(cm.bytes) + " · SHA-256 校验"],
        ["运行参数", (engine.threads || settings.threads) + " 线程 / " + (engine.context || settings.context) + " tokens"],
        ["设备内存", fmtMb(DEVICE.totalMemMb) + " 总 / " + fmtMb(DEVICE.availMemMb) + " 可用"],
        ["引擎内存", engine.rssMb ? engine.rssMb + " MB" : "尚未载入"],
        ["上次生成", ui.lastStats ? (ui.lastStats.generatedTokens + " tokens · " + fmtNum(ui.lastStats.decodeTokPerSec) + " tok/s") : "本次启动后尚无记录"],
        ["版本", "INVELTA " + APP_VERSION + " · 独立实现"]
      ];
      for (var fi = 0; fi < factData.length; fi++) {
        var fact = mk("div", "engine-fact");
        fact.appendChild(mk("span", "", factData[fi][0]));
        fact.appendChild(mk("b", "", factData[fi][1]));
        facts.appendChild(fact);
      }
      card.appendChild(facts);
      var engActions = mk("div", "engine-actions");
      var reloadBtn = makeButton(engine.state === "loading" || engine.state === "extracting" ? "正在载入…" : "重新载入模型", "btn-main small", reloadModelFromSettings);
      reloadBtn.disabled = !!ui.generating || engine.state === "loading" || engine.state === "extracting";
      engActions.appendChild(reloadBtn);
      var resetBtn = makeButton("清空上下文", "btn-ghost small", function () {
        if (ui.generating || engine.state !== "ready") { toast("等生成结束再操作。"); return; }
        try { bridge.resetEngine(); } catch (e) {}
        toast("已清空模型上下文，聊天记录保留。");
      });
      resetBtn.disabled = !!ui.generating || engine.state !== "ready";
      engActions.appendChild(resetBtn);
      var libBtn = makeButton("模型库", "btn-ghost small", function () { openModelLibrary(); });
      libBtn.disabled = !!ui.generating || engine.state === "loading" || engine.state === "extracting";
      engActions.appendChild(libBtn);
      card.appendChild(engActions);
      body.appendChild(card);

      body.appendChild(sectionTitle("动效与等高线"));
      body.appendChild(makeRow("性能模式", "灵动：等高线漂移、流光和入场过渡全开。省电：停掉动效，只留静态等高线。", segmented([{ label: "灵动", value: "lively" }, { label: "省电", value: "eco" }], settings.motionMode, function (v) { setMotionMode(v, { userAction: true }); openSettings(true); })));
      var cinfo = contourInfo();
      var contourBlock = mk("div", "contour-block");
      var cTop = mk("div", "contour-top");
      var cCopy = mk("div", "contour-copy");
      cCopy.appendChild(mk("b", "", "等高线"));
      cCopy.appendChild(mk("span", "", "初始 1 条，每累计 " + fmtInt(CONTOUR_STEP) + " 个模型生成的 tokens 增加 1 条；你输入的内容不计入。每增加一条，当前对话最早的记录会被压缩成一条要点记住，只留关键信息。删除消息不回退，清空全部本地数据会归零。"));
      cTop.appendChild(cCopy);
      var cNow = mk("strong", "contour-now", cinfo.count + " / " + cinfo.max + " 条");
      cNow.id = "contour-now";
      cTop.appendChild(cNow);
      contourBlock.appendChild(cTop);
      var cBar = mk("div", "contour-bar");
      cBar.setAttribute("role", "progressbar");
      cBar.setAttribute("aria-label", "距下一条等高线");
      var cFill = mk("i", "contour-bar-fill");
      cFill.id = "contour-bar-fill";
      cBar.appendChild(cFill);
      contourBlock.appendChild(cBar);
      var cMeta = mk("div", "contour-meta");
      var cTotalWrap = mk("span", "contour-total-wrap", "累计 ");
      var cTotal = mk("b", "", fmtInt(cinfo.total) + " tokens");
      cTotal.id = "contour-total";
      cTotalWrap.appendChild(cTotal);
      cMeta.appendChild(cTotalWrap);
      var cNext = mk("span", "");
      cNext.id = "contour-next";
      cMeta.appendChild(cNext);
      var cEarned = mk("span", "");
      cEarned.id = "contour-earned";
      cMeta.appendChild(cEarned);
      contourBlock.appendChild(cMeta);
      var cCap = mk("div", "contour-cap");
      cCap.appendChild(mk("span", "contour-cap-label", "上限"));
      var cDec = mk("button", "stepper-btn", "−");
      cDec.type = "button"; cDec.id = "contour-cap-dec"; cDec.setAttribute("aria-label", "减少等高线上限");
      var cVal = mk("b", "stepper-value", String(cinfo.max));
      cVal.id = "contour-cap-value"; cVal.setAttribute("aria-live", "polite");
      var cInc = mk("button", "stepper-btn", "+");
      cInc.type = "button"; cInc.id = "contour-cap-inc"; cInc.setAttribute("aria-label", "增加等高线上限");
      function nudgeContourCap(delta) {
        var v = clampInt(clampInt(settings.contourMax === undefined ? 5 : settings.contourMax, 1, CONTOUR_MAX_LIMIT) + delta, 1, CONTOUR_MAX_LIMIT);
        if (v === settings.contourMax) return;
        settings.contourMax = v;
        saveState();
        openSettings(true);
        refreshContours();
        toast("等高线上限：" + v + " 条");
      }
      cDec.addEventListener("click", function () { nudgeContourCap(-1); });
      cInc.addEventListener("click", function () { nudgeContourCap(1); });
      cCap.appendChild(cDec);
      cCap.appendChild(cVal);
      cCap.appendChild(cInc);
      cCap.appendChild(mk("span", "contour-cap-range", "1–" + CONTOUR_MAX_LIMIT + " 条"));
      contourBlock.appendChild(cCap);
      body.appendChild(contourBlock);
      body.appendChild(mk("p", "note", "只统计应用内聊天和酒馆；API 请求不计入。tokens 为估算值。"));
      refreshContours();

      // What the app decided to remember about the current conversation.
      (function () {
        var scope = currentScope();
        if (!scope) return;
        var mems = memoriesForScope(scope);
        var wrap = mk("div", "memory-block");
        var head = mk("div", "memory-head");
        head.appendChild(mk("b", "", "记住的内容"));
        head.appendChild(mk("span", "", mems.length ? ("当前对话已提炼 " + mems.length + " 条要点。") : "当前对话还没有提炼出要点；对话变长后会自动压缩旧记录。"));
        wrap.appendChild(head);
        if (mems.length) {
          var list = mk("ul", "memory-list");
          for (var mi = 0; mi < mems.length; mi++) {
            list.appendChild(mk("li", "", mems[mi].text));
          }
          wrap.appendChild(list);
          var clr = makeButton("清空记忆", "btn-ghost small", function () {
            setMemoriesForScope(scope, []);
            var msgs = messagesForScope(scope);
            if (msgs) for (var mi2 = 0; mi2 < msgs.length; mi2++) if (msgs[mi2]) msgs[mi2].compacted = false;
            saveState();
            openSettings(true);
            toast("已清空记忆");
          });
          clr.classList.add("push");
          wrap.appendChild(clr);
        }
        body.appendChild(wrap);
      })();

      body.appendChild(sectionTitle("运行参数"));
      (function () {
        var v = String((DEVICE && DEVICE.webViewVersion) || "");
        var major = parseInt(v, 10);
        if (v && (!isFinite(major) || major < 80)) {
          body.appendChild(mk("p", "note", "系统 WebView 版本 " + v + " 偏旧（建议 ≥ 80）。旧内核缺少部分 CSS 支持，可能出现无法滑动或排版错乱；在应用商店更新「Android System WebView」即可。"));
        }
      })();
      var changed = (engine.state === "ready" || engine.state === "loading") && ((engine.threads && engine.threads !== settings.threads) || (engine.context && engine.context !== settings.context));
      if (changed) body.appendChild(mk("p", "note warn", "参数已修改，重新载入后生效。"));
      var threadOpts = [2, 4, 6];
      if (threadOpts.indexOf(settings.threads) < 0) threadOpts.unshift(settings.threads);
      body.appendChild(makeRow("推理线程", "线程越多生成越快，发热和耗电也更高。4 GB 内存建议 4 线程。", segmented(threadOpts.map(function (n) { return { label: n + " 线程", value: n }; }), settings.threads, function (v) { if (ui.generating) { toast("等回复结束再调整。"); return; } settings.threads = clampInt(v, 1, 6); saveState(); openSettings(true); }, !!ui.generating)));
      body.appendChild(makeRow("上下文窗口", "2048 能记住更多上下文，占用内存也更多；内存紧张时选 1024。", segmented([{ label: "1024 · 省内存", value: 1024 }, { label: "2048 · 标准", value: 2048 }], settings.context, function (v) { if (ui.generating) { toast("等回复结束再调整。"); return; } settings.context = v === 1024 ? 1024 : 2048; saveState(); openSettings(true); }, !!ui.generating)));
      body.appendChild(mk("p", "note", "提示词按上下文预算裁剪，优先保留最近的消息；超长时先压缩重试一次，仍失败就清掉较早的消息或改用 2048。"));

      body.appendChild(sectionTitle("对话与酒馆"));
      body.appendChild(makeRow("解除限制", "在解码层拦住模型的拒绝开场并重新采样，同时放宽提示词；聊天更直接，酒馆更贴近角色卡。", makeSwitch(settings.unrestricted, function (v) { applyUnrestricted(v); }, false)));
      body.appendChild(makeRow("联网搜索", "提问时先用 Tavily 检索网页摘要，再交给本地模型并标注来源。只把检索词发给 Tavily，不上传对话历史。模型遇到不认识的人名或作品时，可以自己发起一次检索。", makeSwitch(settings.webSearch, function (v) { applyWebSearch(v); }, false)));
      var keyWrap = mk("div", "segmented");
      var keyInput = document.createElement("input");
      keyInput.type = "text"; keyInput.maxLength = 200; keyInput.value = settings.tavilyKey || "";
      keyInput.placeholder = "留空使用内置 Key";
      keyInput.setAttribute("aria-label", "Tavily API Key");
      keyInput.style.cssText = "height:28px;width:196px;padding:0 8px;border:1px solid var(--line);border-radius:6px;background:var(--input-bg);color:var(--text);outline:none;font-size:12px;";
      keyInput.addEventListener("change", function () {
        settings.tavilyKey = String(keyInput.value || "").replace(/\s+/g, "").slice(0, 200);
        keyInput.value = settings.tavilyKey;
        saveState();
        toast(settings.tavilyKey ? "已保存自定义 Tavily Key" : "已恢复使用内置 Tavily Key");
      });
      keyWrap.appendChild(keyInput);
      body.appendChild(makeRow("Tavily API Key", "可选。留空使用内置 Key（随安装包分发，可能被限流）；填自己的 Key 只保存在本机。", keyWrap));
      var nameWrap = mk("div", "segmented");
      var nameInput = document.createElement("input");
      nameInput.type = "text"; nameInput.maxLength = 16; nameInput.value = settings.userName || "你";
      nameInput.setAttribute("aria-label", "你在酒馆中的名字");
      nameInput.style.cssText = "height:28px;width:116px;padding:0 8px;border:1px solid var(--line);border-radius:6px;background:var(--input-bg);color:var(--text);outline:none;font-size:12px;";
      nameInput.addEventListener("change", function () {
        var v = String(nameInput.value || "").replace(/\s+/g, " ").trim().slice(0, 16) || "你";
        settings.userName = v; saveState(); nameInput.value = v;
        updateHeader();
        if (state.mode === "chat") renderMessages("chat", false);
        if (!tavernRoom.hidden) renderMessages("tavern", false);
        renderCards();
        toast("已更新你在酒馆中的名字");
      });
      nameWrap.appendChild(nameInput);
      body.appendChild(makeRow("你在酒馆中的名字", "替换角色卡里的 {{user}}，也作为你消息的署名。", nameWrap));
      body.appendChild(mk("p", "note", "解除限制只改提示词，不改模型；联网搜索只把检索词发给 Tavily。"));

      body.appendChild(sectionTitle("界面音效"));
      var sfxSwitch = makeSwitch(soundEnabled(), function (v) { applySoundEnabled(v); }, false);
      sfxSwitch.id = "sfx-switch";
      sfxSwitch.setAttribute("aria-label", "音效总开关");
      body.appendChild(makeRow("音效总开关", "终末地模式下：进入播放「开机进入桌面」，退出播放「锁屏」，生成失败播放「断开电源」。关掉后应用内所有提示音都不再播放。", sfxSwitch));
      body.appendChild(mk("p", "note", "音频随安装包分发，只在本机播放，不联网；开关对三种提示音同时生效。"));

      body.appendChild(sectionTitle("界面风格"));
      var styleOptions = mk("div", "style-options");
      var styles = [
        { id: "endfield", name: "终末地", desc: "明日方舟式工业编辑 × Apple HIG：纸白或烟黑底、墨黑字、信号黄点睛；白卡浮窗、900 大标题、44px 触控" },
        { id: "plain", name: "简约", desc: "纯白留白：细线图标、药丸控件、底部标签栏，助手消息无气泡" }
      ];
      for (var si = 0; si < styles.length; si++) {
        (function (st) {
          var opt = mk("button", "style-option" + (state.style === st.id ? " is-selected" : ""));
          opt.type = "button";
          opt.appendChild(mk("span", "style-thumb " + st.id));
          opt.appendChild(mk("b", "", st.name));
          opt.appendChild(mk("span", "", st.desc));
          opt.addEventListener("click", function () { setStyle(st.id, { userAction: true }); });
          styleOptions.appendChild(opt);
        })(styles[si]);
      }
      body.appendChild(styleOptions);

      body.appendChild(sectionTitle("聊天背景"));
      var hasBg = !!settings.chatBg && !!storedChatBg();
      var bgCtl = mk("div", "chat-bg-ctl");
      if (hasBg) {
        var bgPrev = mk("img", "chat-bg-preview");
        bgPrev.alt = "";
        bgPrev.src = storedChatBg();
        bgCtl.appendChild(bgPrev);
      }
      var pickBgBtn = makeButton(hasBg ? "更换图片" : "选择图片", "small" + (hasBg ? "" : " btn-main"), function () { pickChatBg(); });
      pickBgBtn.id = "btn-pick-bg";
      bgCtl.appendChild(pickBgBtn);
      if (hasBg) {
        var clearBgBtn = makeButton("清除", "small", function () { clearChatBg(); });
        clearBgBtn.id = "btn-clear-bg";
        bgCtl.appendChild(clearBgBtn);
      }
      body.appendChild(makeRow("聊天背景", "选一张图片作为聊天和酒馆对话的背景，只存本机。", bgCtl));

      body.appendChild(sectionTitle("主题与动态取色"));
      var themeCard = mk("div", "theme-card");
      var tHead = mk("div", "theme-head");
      tHead.appendChild(mk("span", "theme-orb"));
      var tCopy = mk("div", "theme-copy");
      tCopy.appendChild(mk("b", "", "莫奈动态取色 · " + (themeNow.seedName || "自定义") + " " + themeNow.seed));
      var seedNote = settings.seedMode === "wallpaper" && wallpaperSeedAvailable()
        ? ("种子来自系统壁纸，已按 OKLCH 生成整套深浅色；当前" + (themeNow.mode === "dark" ? "深色" : "浅色") + "主题。")
        : (settings.seedMode === "wallpaper"
          ? ("系统没有提供壁纸取色，暂用默认种子 " + themeNow.seed + "；可在下方手动选色。")
          : ("手动指定的种子色，派生出强调色、背景与气泡；当前" + (themeNow.mode === "dark" ? "深色" : "浅色") + "主题。"));
      tCopy.appendChild(mk("span", "", seedNote));
      tHead.appendChild(tCopy);
      themeCard.appendChild(tHead);
      // Theme mode segmented control.
      var modeRow = mk("div", "seed-swatches");
      var modeSeg = segmented([
        { label: "跟随系统", value: "system" },
        { label: "浅色", value: "light" },
        { label: "深色", value: "dark" }
      ], settings.theme, function (v) { setThemeMode(v, { userAction: true }); }, false);
      modeRow.appendChild(modeSeg);
      themeCard.appendChild(modeRow);
      // Seed picker: wallpaper + preset swatches + custom colour.
      var seedRow = mk("div", "seed-swatches");
      var autoBtn = mk("button", "seed-swatch seed-auto" + (settings.seedMode === "wallpaper" ? " is-selected" : ""));
      autoBtn.type = "button";
      autoBtn.setAttribute("aria-label", "使用壁纸动态取色");
      autoBtn.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-wallpaper"/></svg><span>壁纸取色</span>';
      autoBtn.addEventListener("click", function () { setSeed(nativeTheme.seed || settings.seed, "wallpaper", { userAction: true }); });
      seedRow.appendChild(autoBtn);
      for (var pi = 0; pi < THEME_PRESETS.length; pi++) {
        (function (p) {
          var sel = settings.seedMode === "manual" && settings.seed === p.seed;
          var sw = mk("button", "seed-swatch" + (sel ? " is-selected" : ""));
          sw.type = "button";
          sw.setAttribute("aria-label", "种子色：" + p.name);
          sw.title = p.name;
          sw.style.background = "linear-gradient(140deg, " + p.seed + ", " + p.seed + " 45%, var(--m-bg-2) 100%)";
          sw.addEventListener("click", function () { setSeed(p.seed, "manual", { userAction: true }); });
          seedRow.appendChild(sw);
        })(THEME_PRESETS[pi]);
      }
      var customWrap = mk("label", "seed-custom");
      var colorInput = document.createElement("input");
      colorInput.type = "color";
      colorInput.value = settings.seed || DEFAULT_SEED;
      colorInput.setAttribute("aria-label", "自定义种子色");
      colorInput.addEventListener("change", function () { setSeed(colorInput.value, "manual", { userAction: true }); });
      customWrap.appendChild(colorInput);
      customWrap.appendChild(mk("span", "", "自定义"));
      seedRow.appendChild(customWrap);
      themeCard.appendChild(seedRow);
      var liveRow = mk("div", "theme-live");
      liveRow.appendChild(mk("span", "theme-chip c1", "强调色 / 选中"));
      liveRow.appendChild(mk("span", "theme-chip c2", "你的气泡"));
      liveRow.appendChild(mk("span", "theme-chip c3", "助手气泡"));
      themeCard.appendChild(liveRow);
      body.appendChild(themeCard);
      body.appendChild(mk("p", "note", "取色参考 Android Material You：读系统壁纸主色作种子，在 OKLCH 空间派生整套色板。壁纸取色需要系统提供 WallpaperColors（Android 8.1+），没有时用默认种子。"));
      if (state.style === "endfield") body.appendChild(mk("p", "note", "终末地风格固定使用信号黄 #FFFA00 和纸白 / 烟黑底色，这里的取色只作用于简约界面。"));

      body.appendChild(sectionTitle("云端模型（OpenAI 兼容）"));
      body.appendChild(makeRow("使用云端接口", "开启后对话改走你填的 OpenAI 兼容接口（/chat/completions，流式），不再用本机模型。", makeSwitch(settings.cloudEnabled, function (v) {
        settings.cloudEnabled = !!v;
        saveState();
        updateHeader();
        toast(v ? (settings.cloudBaseUrl && settings.cloudModel ? "已切换到云端接口" : "已开启，请填写接口地址与模型名") : "已回到本机模型");
      }, false)));
      var cloudWrap = mk("div", "cloud-fields");
      function cloudField(label, key, placeholder, type) {
        var w = mk("label", "cloud-field");
        w.appendChild(mk("span", "", label));
        var inp = document.createElement("input");
        inp.type = type || "text";
        inp.value = settings[key] || "";
        inp.placeholder = placeholder;
        inp.setAttribute("aria-label", label);
        inp.addEventListener("change", function () {
          settings[key] = String(inp.value || "").trim();
          inp.value = settings[key];
          saveState();
          updateHeader();
        });
        w.appendChild(inp);
        cloudWrap.appendChild(w);
      }
      cloudField("接口地址", "cloudBaseUrl", "https://api.openai.com/v1");
      cloudField("API Key", "cloudApiKey", "sk-…（本地接口可留空）", "password");
      cloudField("模型名", "cloudModel", "gpt-4o-mini");
      body.appendChild(cloudWrap);
      var cloudActions = mk("div", "cloud-actions");
      var cloudTest = mk("button", "btn btn-ghost", "测试连接");
      cloudTest.type = "button";
      cloudTest.id = "btn-cloud-test";
      cloudTest.addEventListener("click", function () {
        if (!settings.cloudBaseUrl) { toast("先填接口地址"); return; }
        if (typeof bridge.cloudModels === "function") bridge.cloudModels(settings.cloudBaseUrl, settings.cloudApiKey || "");
        else toast("当前环境不支持云端接口");
      });
      cloudActions.appendChild(cloudTest);
      body.appendChild(cloudActions);
      if (ui.cloudModels) {
        body.appendChild(mk("p", "note", ui.cloudModels.ok
          ? ("上次测试通过，可用模型：" + ((ui.cloudModels.models || []).slice(0, 8).join("、") || "（接口没有返回列表）"))
          : ("上次测试失败：" + (ui.cloudModels.error || ""))));
      }
      body.appendChild(mk("p", "note", "对话内容会发送给你填的接口；地址、Key 与模型名只保存在本机。"));

      body.appendChild(sectionTitle("API 与本地数据"));
      var dataActions = mk("div", "engine-actions");
      dataActions.appendChild(makeButton("打开本地 API 端口设置", "btn-ghost small", function () { openApiModal(); }));
      dataActions.appendChild(makeButton("清空全部本地数据", "btn-ghost small danger", function () {
        openConfirm("清空全部本地数据？", "聊天记录、酒馆角色卡、设置与 API 端口配置都会从这台手机删除，无法撤销。模型文件不会被删除。", "全部清空", "取消", function () {
          if (ui.api.state === "running" || ui.api.state === "starting") { try { bridge.stopApi(); } catch (e) {} }
          ui.api = { state: "stopped", port: 0, allowLan: false, error: "", baseUrl: "" };
          state = blankState(); settings = state.settings;
          saveState();
          setStyle(state.style, { persist: false });
          setMotionMode(settings.motionMode, {});
          refreshContours();
          ui.lastStats = null;
          updateScreen();
          toast("已清空全部本地数据");
          closeModal();
        });
      }));
      body.appendChild(dataActions);
      body.appendChild(mk("p", "note", "API 默认只监听 127.0.0.1，不对局域网开放。界面本身不请求网络；联网搜索只在开启后由原生层把检索词发给 Tavily。"));

      body.appendChild(sectionTitle("关于"));
      body.appendChild(mk("p", "about-text", "INVELTA：本机模型推理、OpenAI 兼容端口、联网搜索，聊天与酒馆两种模式，终末地 / 简约两套界面。思路参考 ccch1mneyyy/dsh-go，未使用其源码。"));
      body.appendChild(mk("p", "about-text", "内置 Qwen3.5-0.8B Q4_K_M（Apache-2.0），另可下载 Qwen3.5-2B-magic-RP（ModelScope）；推理用 llama.cpp v1.2.0（MIT）。聊天记录、角色卡和设置只存本机。"));
      body.appendChild(mk("p", "about-text", "终末地风格为自行实现，未使用《明日方舟：终末地》的图片、标志、字体或代码；取色参考 Material You。字体 DSH Sans SC / DSH Tech（SIL OFL 1.1），图标 Remix Icon（Apache-2.0）。详见 NOTICE。"));
    });
    if (keepScroll) requestAnimationFrame(function () { modalBody.scrollTop = keepScroll; });
  }

  function openApiModal(preserveScroll) {
    var keepScroll = preserveScroll && ui.modal === "api" ? modalBody.scrollTop : 0;
    openModal("api", "", "本地 API 端口", function (body) {
      var live = ui.api.state === "running";
      var starting = ui.api.state === "starting";
      var head = mk("div", "api-head " + (live ? "running" : (starting ? "starting" : (ui.api.state === "error" ? "error" : ""))));
      head.appendChild(mk("span", "orb"));
      var hc = mk("div", "api-head-copy");
      hc.appendChild(mk("b", "", "OpenAI 兼容端口 · " + apiStateLabel()));
      var desc = live ? ("正在监听 " + (ui.api.allowLan ? "0.0.0.0" : "127.0.0.1") + ":" + ui.api.port + " · 模型 " + currentModelMeta().apiId) : (starting ? "正在启动本地 HTTP 服务…" : (ui.api.state === "error" ? (ui.api.error || "端口启动失败，请换一个端口重试。") : "未启动。启动后，本机上的客户端可以调用本地 Qwen。"));
      hc.appendChild(mk("span", "", desc));
      head.appendChild(hc);
      body.appendChild(head);
      if (ui.api.state === "error") body.appendChild(mk("p", "note warn", "启动失败：" + (ui.api.error || "未知错误") + "。端口可能被占用，或系统不允许监听。"));

      var portInput = document.createElement("input");
      portInput.type = "number"; portInput.min = "1024"; portInput.max = "65535"; portInput.step = "1";
      portInput.value = String(live ? ui.api.port : settings.apiPort);
      portInput.disabled = live || starting;
      portInput.setAttribute("aria-label", "API 端口");
      portInput.style.cssText = "height:32px;width:108px;padding:0 8px;border:1px solid var(--line);border-radius:7px;background:var(--input-bg);color:var(--text);font-family:var(--mono);font-size:12px;outline:none;";
      portInput.addEventListener("change", function () {
        var p = parseInt(String(portInput.value).trim(), 10);
        if (isFinite(p) && p >= 1024 && p <= 65535) { settings.apiPort = p; saveState(); }
      });
      body.appendChild(makeRow("端口", "默认 8787。需先停用端口再改，范围 1024–65535。", portInput));
      var lanSwitch = makeSwitch(settings.apiLan, function (checked) {
        if (!live && !starting) {
          var draftPort = parseInt(String(portInput.value).trim(), 10);
          if (isFinite(draftPort) && draftPort >= 1024 && draftPort <= 65535) settings.apiPort = draftPort;
        }
        settings.apiLan = !!checked; saveState(); openApiModal(true);
      }, live || starting);
      body.appendChild(makeRow("允许局域网访问", "默认关闭。开启后监听 0.0.0.0，同一 Wi-Fi 下的设备也能访问。只建议在可信网络使用。", lanSwitch));

      var actions = mk("div", "engine-actions");
      if (live || starting) {
        var stopBtn = makeButton(starting ? "正在启动…" : "停止端口", "btn-ghost small danger", stopApiFromUi);
        stopBtn.disabled = starting;
        actions.appendChild(stopBtn);
        if (!starting) actions.appendChild(makeButton("重启端口", "btn-ghost small", function () { startApiFromUi(settings.apiPort, settings.apiLan); }));
      } else {
        actions.appendChild(makeButton("启动端口", "btn-main small", function () {
          var p = clampInt(portInput.value, 1024, 65535);
          if (String(p) !== String(portInput.value).trim() || p < 1024 || p > 65535) { toast("请输入 1024–65535 之间的端口号。"); return; }
          startApiFromUi(p, settings.apiLan);
        }));
      }
      body.appendChild(actions);
      body.appendChild(mk("p", "note", "应用在前台且模型已载入时端口可用；切到后台可能被系统挂起。接口不校验 Key（任意非空值都接受）。解除限制开关对 API 生效，单次请求可用请求头 X-DSHGO-Unrestricted: 1/0 或请求体 unrestricted 覆盖。"));

      var url = live ? ("http://127.0.0.1:" + ui.api.port + "/v1") : ("http://127.0.0.1:" + settings.apiPort + "/v1");
      body.appendChild(sectionTitle("连接信息"));
      body.appendChild(codeLine("Base URL", url));
      body.appendChild(codeLine("模型名", MODEL_ID));
      body.appendChild(mk("p", "note", "支持 OpenAI Chat Completions 客户端。Base URL 用上面的地址，API Key 填任意非空值，模型名填 " + MODEL_ID + "（其他名字会原样接受）。"));

      body.appendChild(sectionTitle("可用接口"));
      body.appendChild(mk("p", "about-text", "GET  /health · GET  /v1/models · GET  /v1/models/{id} · POST /v1/chat/completions（JSON 或 SSE 流式，亦支持 /chat/completions 别名）"));
      body.appendChild(codeLine("健康检查", "http://127.0.0.1:" + (live ? ui.api.port : settings.apiPort) + "/health"));
      var example = 'curl http://127.0.0.1:' + (live ? ui.api.port : settings.apiPort) + '/v1/chat/completions \\\n' +
        '  -H "Content-Type: application/json" \\\n' +
        '  -H "Authorization: Bearer local" \\\n' +
        "  -d '{\"model\":\"" + MODEL_ID + "\",\"messages\":[{\"role\":\"user\",\"content\":\"你好\"}],\"stream\":true}'";
      var code = mk("pre", "code-card", example);
      body.appendChild(code);
      var copyWrap = mk("div", "engine-actions");
      copyWrap.appendChild(makeButton(live ? "复制 curl 示例" : "复制（启动后可用）", "btn-ghost small", function () { copyText(example); }));
      body.appendChild(copyWrap);
      body.appendChild(mk("p", "note", "从电脑调用本机端口：adb forward tcp:" + settings.apiPort + " tcp:" + settings.apiPort + "，再访问 http://127.0.0.1:" + settings.apiPort + "。如果要让同一 Wi-Fi 的其他设备直连，先停用端口，开启“允许局域网访问”，然后用手机 IP。"));
      var foot = mk("div", "modal-actions");
      foot.appendChild(makeButton("关闭", "btn-ghost", closeModal));
      body.appendChild(foot);
    });
    if (keepScroll) requestAnimationFrame(function () { modalBody.scrollTop = keepScroll; });
  }

  function codeLine(label, value) {
    var wrap = mk("div", "code-line");
    var code = mk("code", "", value);
    wrap.appendChild(code);
    var b = makeButton("复制", "btn btn-ghost", function () { copyText(value); });
    b.setAttribute("aria-label", "复制" + label);
    wrap.appendChild(b);
    return wrap;
  }

  // ------------------------------------------------------------------
  // Character editor / import
  // ------------------------------------------------------------------
  function field(labelText, hint, id, opts) {
    opts = opts || {};
    var wrap = mk("label", "field" + (opts.full ? " full" : ""));
    var lab = mk("label");
    lab.appendChild(mk("span", "", labelText));
    if (hint) lab.appendChild(mk("em", "", hint));
    wrap.appendChild(lab);
    var ctl;
    if (opts.rows) { ctl = document.createElement("textarea"); ctl.rows = opts.rows; }
    else { ctl = document.createElement("input"); ctl.type = "text"; }
    ctl.id = id;
    ctl.maxLength = opts.max || 500;
    if (opts.value !== undefined && opts.value !== null) ctl.value = String(opts.value);
    if (opts.placeholder) ctl.placeholder = opts.placeholder;
    ctl.autocomplete = "off";
    ctl.spellcheck = false;
    wrap.appendChild(ctl);
    return wrap;
  }
  function openCardEditor(cardId) {
    if (ui.generating) { toast("正在生成，结束后再编辑。"); return; }
    var editing = null;
    if (cardId) editing = cardById(cardId);
    var draft = editing ? editing : { name: "", tagline: "", description: "", personality: "", scenario: "", first_mes: "", mes_example: "", system_prompt: "", post_history_instructions: "", avatar: "" };
    openModal("card-editor", "", editing ? "编辑角色卡" : "新建角色卡", function (body) {
      body.appendChild(mk("p", "form-intro", "应用不提供默认人物。支持 SillyTavern 的常用字段；保存后只存在本机。"));
      var grid = mk("div", "form-grid");
      // Avatar: the character's face in the tavern room and in the chat.
      var avRow = mk("div", "avatar-row");
      var avPrev = mk("div", "avatar-preview");
      var avImg = document.createElement("img");
      avImg.alt = "";
      if (draft.avatar) avImg.src = draft.avatar;
      else avImg.hidden = true;
      avPrev.appendChild(avImg);
      var avFallback = mk("span", "", initials(draft.name || "角"));
      if (!draft.avatar) avPrev.appendChild(avFallback);
      function refreshAvatarPreview() {
        if (draft.avatar) { avImg.src = draft.avatar; avImg.hidden = false; avFallback.hidden = true; }
        else { avImg.hidden = true; avFallback.hidden = false; }
      }
      avRow.appendChild(avPrev);
      var avBtns = mk("div", "avatar-btns");
      // The editor owns the avatar target for as long as it is open, so a
      // picked image lands on this card.
      ui.avatarTarget = {
        apply: function (url) {
          draft.avatar = url;
          refreshAvatarPreview();
          toast("头像已选择，保存后生效");
        }
      };
      avBtns.appendChild(makeButton(draft.avatar ? "更换头像" : "设置头像", "btn-ghost small", function () {
        if (!bridge || typeof bridge.pickAvatar !== "function") { toast("这个版本不支持选择头像。"); return; }
        try { bridge.pickAvatar(); } catch (e) { toast("无法打开图片选择器"); }
      }));
      if (draft.avatar) {
        avBtns.appendChild(makeButton("清除", "btn-ghost small", function () {
          draft.avatar = "";
          refreshAvatarPreview();
        }));
      }
      avRow.appendChild(avBtns);
      grid.appendChild(avRow);
      grid.appendChild(field("名字", "最多 40 字 · 必填", "cf-name", { full: false, max: 40, value: draft.name, placeholder: "角色名" }));
      grid.appendChild(field("一句话简介", "显示在列表里 · 最多 80 字", "cf-tagline", { full: false, max: 80, value: draft.tagline, placeholder: "例如：夜班公交司机" }));
      grid.appendChild(field("角色设定 / 外貌与背景", "最多 1800 字", "cf-description", { full: true, rows: 4, max: 1800, value: draft.description, placeholder: "身份、外貌、经历。具体一点，角色会更好演。" }));
      grid.appendChild(field("性格", "最多 600 字", "cf-personality", { full: true, rows: 2, max: 600, value: draft.personality, placeholder: "话不多、先答后想、嘴硬心软…" }));
      grid.appendChild(field("场景 / 世界观", "最多 500 字", "cf-scenario", { full: true, rows: 2, max: 500, value: draft.scenario, placeholder: "故事发生的地点、时间，以及你们正在做什么。" }));
      grid.appendChild(field("开场白", "新对话的第一条消息 · 最多 1000 字", "cf-first-mes", { full: true, rows: 3, max: 1000, value: draft.first_mes, placeholder: "例如：书在靠窗那排。要找哪一本？" }));
      grid.appendChild(field("对话示例", "可使用 {{user}} / {{char}} 与 <START> · 最多 1000 字", "cf-example", { full: true, rows: 3, max: 1000, value: draft.mes_example, placeholder: "<START>\n{{user}}: 有什么新到的书吗？\n{{char}}: 刚收了一套旧版地方志，还没上架。" }));
      grid.appendChild(field("角色补充指令（可选）", "始终生效 · 最多 1000 字", "cf-system", { full: true, rows: 2, max: 1000, value: draft.system_prompt, placeholder: "只写给模型的角色行为说明；留空也可以。" }));
      grid.appendChild(field("后置指令（可选）", "仅在解除限制开启时使用 · 最多 600 字", "cf-post", { full: true, rows: 2, max: 600, value: draft.post_history_instructions, placeholder: "解除限制时追加的角色扮演约束…" }));
      body.appendChild(grid);
      var err = mk("p", "form-error");
      body.appendChild(err);
      body.appendChild(mk("p", "note", "只有名字必填。角色卡会拼进提示词；人设较长时先裁剪次要字段，优先保留“角色设定”。"));
      var actions = mk("div", "modal-actions");
      if (editing) {
        var del = makeButton("删除角色", "btn-ghost danger", function () { var id = editing.id; closeModal(); deleteCard(id); });
        del.classList.add("push");
        actions.appendChild(del);
      }
      actions.appendChild(makeButton("取消", "btn-ghost", closeModal));
      var save = makeButton(editing ? "保存修改" : "保存并开始", "btn-main", function () {
        var next = {};
        next.name = String($("cf-name").value || "").replace(/\s+/g, " ").trim();
        if (!next.name) { err.textContent = "名字不能为空。"; $("cf-name").focus(); return; }
        next.avatar = draft.avatar || "";
        next.tagline = $("cf-tagline").value || "";
        next.description = $("cf-description").value || "";
        next.personality = $("cf-personality").value || "";
        next.scenario = $("cf-scenario").value || "";
        next.first_mes = $("cf-first-mes").value || "";
        next.mes_example = $("cf-example").value || "";
        next.system_prompt = $("cf-system").value || "";
        next.post_history_instructions = $("cf-post").value || "";
        var normalized = TK.normalizeCard(next, editing ? editing.id : null, TK.mkId);
        if (!normalized || !normalized.name) { err.textContent = "角色卡内容无效。"; return; }
        normalized.created = editing ? editing.created : Date.now();
        normalized.updated = Date.now();
        if (editing) {
          normalized.id = editing.id;
          for (var i = 0; i < state.tavern.cards.length; i++) if (state.tavern.cards[i].id === editing.id) { state.tavern.cards[i] = normalized; break; }
          saveState();
          closeModal();
          if (state.tavern.activeCardId === editing.id) { updateScreen(); }
          else { renderCards(); updateHeader(); }
          toast("已保存角色卡修改");
        } else {
          state.tavern.cards.push(normalized);
          state.tavern.chats[normalized.id] = [];
          state.mode = "tavern";
          state.tavern.activeCardId = normalized.id;
          var greeting = cardGreetingMessage(normalized);
          if (greeting) state.tavern.chats[normalized.id].push(greeting);
          saveState();
          closeModal();
          updateScreen();
          input.value = ""; autoGrow();
          toast("角色卡已创建");
        }
      });
      actions.appendChild(save);
      body.appendChild(actions);
    });
  }
  function importRawCard(raw, sourceLabel) {
    var card = TK.normalizeCard(raw, null, TK.mkId);
    if (!card || !card.name) throw new Error("角色卡缺少名字。");
    card.created = Date.now(); card.updated = Date.now();
    state.tavern.cards.push(card);
    state.tavern.chats[card.id] = [];
    saveState();
    renderCards();
    updateHeader();
    toast("已导入角色卡：" + card.name + (sourceLabel ? "（" + sourceLabel + "）" : ""));
    return card;
  }
  async function handleImportFile(file) {
    if (!file) return;
    try {
      var lower = String(file.name || "").toLowerCase();
      var raw;
      if (lower.endsWith(".png") || file.type === "image/png") {
        var buf = await file.arrayBuffer();
        raw = await TK.parsePngCard(buf);
        importRawCard(raw, "PNG");
      } else if (lower.endsWith(".json") || file.type === "application/json") {
        var text = await file.text();
        raw = JSON.parse(text);
        if (!raw || typeof raw !== "object") throw new Error("JSON 不是角色卡。");
        importRawCard(raw, "JSON");
      } else {
        throw new Error("只支持 .json 和 .png 角色卡文件。");
      }
    } catch (e) {
      toast("导入失败：" + (e && e.message ? e.message : "无法读取文件"), 3800);
    } finally {
      try { fileImport.value = ""; } catch (e) {}
    }
  }

  // ------------------------------------------------------------------
  // Event binding
  // ------------------------------------------------------------------
  function updateViewport() {
    var vv = window.visualViewport;
    var h = vv ? vv.height : window.innerHeight;
    ui.viewportH = h;
    document.documentElement.style.setProperty("--app-h", Math.max(1, Math.round(h)) + "px");
  }
  function onClickTabs(ev) {
    var b = ev.currentTarget;
    switchMode(b.getAttribute("data-mode"));
  }
  function toggleStyleByButton() {
    setStyle(nextStyle(state.style), { userAction: true });
  }
  function bindEvents() {
    tabs.chat.addEventListener("click", onClickTabs);
    tabs.tavern.addEventListener("click", onClickTabs);
    stylePill.addEventListener("click", toggleStyleByButton);
    $("btn-theme").addEventListener("click", cycleTheme);
    apiPill.addEventListener("click", function () { openApiModal(); });
    settingsBtn.addEventListener("click", function () { openSettings(); });
    if (barMenu) barMenu.addEventListener("click", function () { if (isDrawerOpen()) closeDrawer(); else openDrawer(); });
    if (tabBar.chat) tabBar.chat.addEventListener("click", function () { switchMode("chat"); });
    if (tabBar.tavern) tabBar.tavern.addEventListener("click", function () { switchMode("tavern"); });
    if (tabBar.settings) tabBar.settings.addEventListener("click", function () { openSettings(); });
    if (drawerRoot) {
      $("drawer-backdrop").addEventListener("click", closeDrawer);
      $("btn-drawer-new").addEventListener("click", drawerNewChat);
    }

    btnSend.addEventListener("click", function () { if (ui.generating) cancelGeneration(); else sendMessage(); });
    btnNewChat.addEventListener("click", function () { var sc = currentScope(); if (sc) newChat(sc); });
    unrestrictedChip.addEventListener("click", function () { applyUnrestricted(!settings.unrestricted, false); });
    if (webSearchChip) webSearchChip.addEventListener("click", function () { applyWebSearch(!settings.webSearch, false); });
    input.addEventListener("input", function () { autoGrow(); updateSendButton(); });
    input.addEventListener("keydown", function (ev) {
      if (ev.key !== "Enter" || ev.shiftKey || ev.isComposing) return;
      ev.preventDefault();
      if (!ui.generating) sendMessage();
    });
    input.addEventListener("focus", function () {
      if (isCoarsePointer() || window.innerWidth <= 700) {
        setTimeout(function () { if (document.activeElement === input) { app.classList.add("kb-open"); updateViewport(); } }, 160);
      }
    });
    input.addEventListener("blur", function () {
      setTimeout(function () {
        if (document.activeElement !== input) { app.classList.remove("kb-open"); updateViewport(); }
      }, 90);
    });

    chatMessages.addEventListener("click", function (ev) { onMessagesClick("chat", ev); });
    tavernMessages.addEventListener("click", function (ev) { onMessagesClick("tavern", ev); });

    $("btn-new-card").addEventListener("click", function () { openCardEditor(null); });
    $("btn-empty-new").addEventListener("click", function () { openCardEditor(null); });
    $("btn-import-card").addEventListener("click", function () { if (ui.generating) { toast("正在生成，结束后再导入。"); return; } fileImport.click(); });
    $("btn-empty-import").addEventListener("click", function () { if (ui.generating) { toast("正在生成，结束后再导入。"); return; } fileImport.click(); });
    fileImport.addEventListener("change", function () { handleImportFile(fileImport.files && fileImport.files[0]); });
    cardsGrid.addEventListener("click", function (ev) {
      var target = ev.target.closest ? ev.target.closest("[data-card-action]") : null;
      if (!target) return;
      var item = target.closest(".card-item");
      if (!item) return;
      var id = item.getAttribute("data-card-id");
      var action = target.getAttribute("data-card-action");
      if (action === "open") openCard(id);
      else if (action === "edit") openCardEditor(id);
      else if (action === "delete") deleteCard(id);
    });
    $("btn-room-back").addEventListener("click", showTavernHome);
    $("btn-room-edit").addEventListener("click", function () { var c = activeCard(); if (c) openCardEditor(c.id); });
    $("btn-room-new").addEventListener("click", function () { newChat("tavern"); });

    $("modal-close").addEventListener("click", closeModal);
    $("modal-backdrop").addEventListener("click", closeModal);
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" || ev.key === "Esc") {
        if (ui.modal) { closeModal(); ev.preventDefault(); }
        else if (isDrawerOpen()) { closeDrawer(); ev.preventDefault(); }
      }
    });
    window.addEventListener("resize", updateViewport);
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", updateViewport);
      window.visualViewport.addEventListener("scroll", updateViewport);
    }
    document.addEventListener("visibilitychange", function () {
      // Pause decorative animations in the background to save battery; resume on return.
      if (document.hidden) app.setAttribute("data-paused", "true");
      else { app.removeAttribute("data-paused"); updateViewport(); }
    });
    modalRoot.addEventListener("click", function (ev) { /* inner clicks are handled directly by buttons */ });
  }

  window.__dshgoBack = function () {
    if (ui.modal) { closeModal(); return true; }
    if (ui.generating) { toast("正在生成，稍后再试。"); return true; }
    if (state.mode === "tavern" && activeCard()) { showTavernHome(); return true; }
    if (state.mode === "tavern") { switchMode("chat"); return true; }
    try { bridge.finishApp(); } catch (e) {}
    return true;
  };

  window.__DSHGO_EVENT__ = function (payload) {
    var ev;
    try { ev = typeof payload === "string" ? JSON.parse(payload) : payload; } catch (e) { return; }
    if (!ev || !ev.type) return;
    try {
      if (ev.type === "engine") applyEngineEvent(ev);
      else if (ev.type === "api") applyApiEvent(ev);
      else if (ev.type === "model") applyModelEvent(ev);
      else if (ev.type === "websearch") onWebSearchEvent(ev);
      else if (ev.type === "image") onImageEvent(ev);
      else if (ev.type === "cloudtoken") onCloudTokenEvent(ev);
      else if (ev.type === "clouddone") onCloudDoneEvent(ev);
      else if (ev.type === "cloudmodels") onCloudModelsEvent(ev);
      else if (ev.type === "token") onTokenEvent(ev);
      else if (ev.type === "done") {
        // A compression run is a separate background request.
        if (ui.compress && ev.requestId === ui.compress.id) { onCompressDone(ev); return; }
        var g = ui.generating;
        if (!g || ev.requestId !== g.id) return;
        if (!ev.ok && (ev.cancelled || ev.finishReason === "cancel")) {
          // A tool search cancels the turn on purpose and restarts it.
          if (g.toolSearch) return;
          finalizeCancel(g);
          return;
        }
        onDoneEvent(ev);
      }
    } catch (e) {
      if (window.console) console.error(e);
    }
  };

  // ------------------------------------------------------------------
  // Preview QA fixtures (only available in the desktop preview harness)
  // ------------------------------------------------------------------
  function seedPreviewUsage() {
    state.usage = { totalTokens: 12345678 };
    refreshContours();
  }
  function seedChatQA() {
    ensureActiveSession().messages = [
      { role: "assistant", content: "晚上好。我是跑在这台手机上的 Qwen3.5-0.8B，断网也能用。", ts: Date.now() - 140000 },
      { role: "user", content: "那你和云端的大模型有什么不一样？", ts: Date.now() - 90000 },
      { role: "assistant", content: "体积小，话也少一点。0.8B、4-bit 量化，靠 CPU 算。\n写提纲、改句子、查常识够用，复杂的推理容易出错。", ts: Date.now() - 85000 }
    ];
    seedPreviewUsage();
  }
  function seedCardsQA() {
    // Preview-only demo fixtures are injected by the preview harness and are NOT
    // packaged into the APK. The shipped app starts with zero cards.
    var fixtures = Array.isArray(window.__DSHGO_PREVIEW_CARDS__) ? window.__DSHGO_PREVIEW_CARDS__ : [];
    state.tavern.cards = fixtures.map(function (raw) {
      var c = TK.normalizeCard(raw, raw.id || TK.mkId("qa-card"), TK.mkId);
      c.created = Date.now(); c.updated = Date.now();
      return c;
    });
    state.tavern.chats = {};
    for (var i = 0; i < state.tavern.cards.length; i++) state.tavern.chats[state.tavern.cards[i].id] = [];
    state.tavern.activeCardId = null;
    seedPreviewUsage();
    return state.tavern.cards[0] || null;
  }
  function seedTavernRoomQA() {
    var c1 = seedCardsQA();
    if (!c1) return;
    state.mode = "tavern"; state.tavern.activeCardId = c1.id;
    var greeting = TK.applyMacros(c1.first_mes, c1, settings.userName || "你");
    state.tavern.chats[c1.id] = [
      { role: "assistant", content: greeting, ts: Date.now() - 180000 },
      { role: "user", content: "有什么新到的书吗？", ts: Date.now() - 120000 },
      { role: "assistant", content: "刚收了一套旧版地方志，还没上架。\n想看的话我去拿，你先把伞放门口。", ts: Date.now() - 115000 }
    ];
  }
  function seedWebSearchQA() {
    ensureActiveSession().messages = [
      { role: "user", content: "厦门明天天气怎么样？", ts: Date.now() - 90000 },
      { role: "assistant", content: "明天厦门多云转晴，18–26℃。[1]\n白天东南风 3 级，出门带把伞防晒。[2]", ts: Date.now() - 85000,
        sources: [
          { title: "厦门天气预报 - 中国天气网", url: "https://www.weather.com.cn/weather/101230201.shtml" },
          { title: "厦门未来一周天气趋势", url: "https://www.tianqi.com/xiamen/" }
        ] }
    ];
    settings.webSearch = true;
    seedPreviewUsage();
  }
  function seedDrawerQA() {
    seedChatQA();
    var first = activeSession();
    first.createdAt = Date.now() - 7200000;
    first.updatedAt = Date.now() - 3600000;
    var older = blankChatSession();
    older.messages = [
      { role: "user", content: "明天要带伞吗？", ts: Date.now() - 86400000 - 240000 },
      { role: "assistant", content: "看你在哪个城市。把城市名告诉我，我再帮你查。", ts: Date.now() - 86400000 - 235000 }
    ];
    older.createdAt = older.messages[0].ts;
    older.updatedAt = older.messages[1].ts;
    state.chat.sessions.unshift(older);
    state.chat.activeId = first.id;
  }
  function seedMarkdownQA() {
    seedChatQA();
    var sess = activeSession();
    sess.messages = [
      { role: "user", content: "帮我规划杭州两日游，用 Markdown 说明", ts: Date.now() - 90000 },
      { role: "assistant", content: [
        "## 杭州两日游",
        "",
        "第一天可以这样走：**上午** `西湖`，下午：",
        "",
        "1. 断桥残雪 → 白堤",
        "2. 三潭印月（记得带现金）",
        "3. 晚上看 *西湖音乐喷泉*",
        "",
        "- 住宿选 **湖滨**，交通方便",
        "- 吃饭试试：片儿川、西湖醋鱼",
        "",
        "> 提示：周末人多，建议 8 点前出门。",
        "",
        "```python",
        "def budget(days, per_day=300):",
        "    return days * per_day",
        "```",
        "",
        "| 项目 | 预算 |",
        "| --- | ---: |",
        "| 住宿 | ¥600 |",
        "| 餐饮 | ¥300 |",
        "",
        "详情见 [杭州旅游官网](https://example.com/hangzhou)。"
      ].join("\n"), ts: Date.now() - 60000, finish: "stop", stats: { generatedTokens: 182, decodeTokPerSec: 7.4 } }
    ];
    sess.createdAt = sess.messages[0].ts;
    sess.updatedAt = sess.messages[1].ts;
  }
  function runQA(q) {
    if (!q) return;
    bootScreen.classList.add("is-hidden");
    bootScreen.style.display = "none";
    if (q === "chat_empty") { state.mode = "chat"; setStyle("plain", { persist: false }); updateScreen(); return; }
    if (q === "chat_seed") { seedChatQA(); state.mode = "chat"; setStyle("plain", { persist: false }); updateScreen(); return; }
    if (q === "tavern_empty") { state.mode = "tavern"; state.tavern.activeCardId = null; state.tavern.cards = []; state.tavern.chats = {}; setStyle("plain", { persist: false }); updateScreen(); return; }
    if (q === "tavern_cards") { seedCardsQA(); state.mode = "tavern"; setStyle("plain", { persist: false }); updateScreen(); return; }
    if (q === "tavern_room") { seedTavernRoomQA(); setStyle("plain", { persist: false }); updateScreen(); return; }
    if (q === "character_edit") { seedCardsQA(); state.mode = "tavern"; setStyle("plain", { persist: false }); updateScreen(); openCardEditor(null); return; }
    if (q === "character_edit_saved") { seedCardsQA(); state.mode = "tavern"; state.tavern.activeCardId = state.tavern.cards[0].id; setStyle("plain", { persist: false }); updateScreen(); openCardEditor(state.tavern.cards[0].id); return; }
    if (q === "settings") { seedChatQA(); setStyle("plain", { persist: false }); updateScreen(); openSettings(); return; }
    if (q === "api") { seedChatQA(); setStyle("plain", { persist: false }); updateScreen(); openApiModal(); return; }
    if (q === "api_running") { seedChatQA(); setStyle("plain", { persist: false }); updateScreen(); ui.api.state = "running"; ui.api.port = 8787; ui.api.allowLan = false; ui.api.baseUrl = "http://127.0.0.1:8787/v1"; updateApiIndicators(); openApiModal(); return; }
    if (q === "style_plain_tavern") { seedTavernRoomQA(); setStyle("plain", { persist: false }); updateScreen(); return; }
    if (q === "style_plain_api") { seedChatQA(); setStyle("plain", { persist: false }); updateScreen(); ui.api.state = "running"; ui.api.port = 8787; updateApiIndicators(); openApiModal(); return; }
    if (q === "style_plain_settings") { seedChatQA(); setStyle("plain", { persist: false }); updateScreen(); openSettings(); return; }
    if (q === "style_plain_motion_lively") { seedChatQA(); setStyle("plain", { persist: false }); setMotionMode("lively", {}); updateScreen(); openSettings(); return; }
    if (q === "style_endfield_chat") { seedChatQA(); setStyle("endfield", { persist: false }); state.mode = "chat"; updateScreen(); return; }
    if (q === "style_endfield_tavern") { seedTavernRoomQA(); setStyle("endfield", { persist: false }); updateScreen(); return; }
    if (q === "style_endfield_chat_empty") { state.mode = "chat"; ensureActiveSession().messages = []; seedPreviewUsage(); setStyle("endfield", { persist: false }); updateScreen(); return; }
    if (q === "style_endfield_empty") { state.mode = "tavern"; state.tavern.cards = []; state.tavern.chats = {}; state.tavern.activeCardId = null; seedPreviewUsage(); setStyle("endfield", { persist: false }); updateScreen(); return; }
    if (q === "style_endfield_cards") { seedCardsQA(); state.mode = "tavern"; setStyle("endfield", { persist: false }); updateScreen(); return; }
    if (q === "style_endfield_edit") { seedCardsQA(); state.mode = "tavern"; setStyle("endfield", { persist: false }); updateScreen(); openCardEditor(null); return; }
    if (q === "style_endfield_api") { seedChatQA(); setStyle("endfield", { persist: false }); updateScreen(); ui.api.state = "running"; ui.api.port = 8787; ui.api.allowLan = false; ui.api.baseUrl = "http://127.0.0.1:8787/v1"; updateApiIndicators(); openApiModal(); return; }
    if (q === "style_endfield_settings") { seedChatQA(); setStyle("endfield", { persist: false }); updateScreen(); openSettings(); return; }
    if (q === "style_endfield_motion_lively") { seedChatQA(); setStyle("endfield", { persist: false }); setMotionMode("lively", {}); updateScreen(); openSettings(); return; }
    if (q === "style_endfield_websearch") { seedWebSearchQA(); setStyle("endfield", { persist: false }); updateScreen(); return; }
    if (q === "style_plain_websearch") { seedWebSearchQA(); setStyle("plain", { persist: false }); updateScreen(); return; }
    if (q === "drawer_plain") { seedDrawerQA(); setStyle("plain", { persist: false }); state.mode = "chat"; updateScreen(); openDrawer(); return; }
    if (q === "drawer_endfield") { seedDrawerQA(); setStyle("endfield", { persist: false }); state.mode = "chat"; updateScreen(); openDrawer(); return; }
    if (q === "md_plain") { seedMarkdownQA(); setStyle("plain", { persist: false }); state.mode = "chat"; updateScreen(); return; }
    if (q === "md_endfield") { seedMarkdownQA(); setStyle("endfield", { persist: false }); state.mode = "chat"; updateScreen(); return; }
    if (q === "chat_bg_plain") { seedChatQA(); setStyle("plain", { persist: false }); state.mode = "chat"; updateScreen(); try { bridge.pickImage(); } catch (e) {} setTimeout(function () { toastEl.classList.remove("is-show"); }, 420); return; }
  }
  function installTestHooks() {
    window.__dshgoTest = {
      setCloud: function (o) {
        o = o || {};
        settings.cloudEnabled = !!o.enabled;
        settings.cloudBaseUrl = o.baseUrl || "";
        settings.cloudApiKey = o.apiKey || "";
        settings.cloudModel = o.model || "";
        saveState();
        updateHeader();
      },
      getState: function () {
        return {
          style: state.style, mode: state.mode, engine: engine.state, engineThreads: engine.threads, engineContext: engine.context,
          generating: !!ui.generating, stopRequested: ui.stopRequested, modal: ui.modal,
          messages: JSON.parse(JSON.stringify(messagesForScope(currentScope()) || [])),
          chatMessages: JSON.parse(JSON.stringify(messagesForScope("chat") || [])),
          sessions: state.chat.sessions.map(function (s) { return { id: s.id, title: sessionTitle(s), count: s.messages.length, active: s.id === state.chat.activeId }; }),
          activeSessionId: state.chat.activeId,
          drawerOpen: isDrawerOpen(),
          chatBg: !!settings.chatBg && !!storedChatBg(),
          cards: state.tavern.cards.map(function (c) { return { id: c.id, name: c.name, tagline: c.tagline }; }),
          activeCardId: state.tavern.activeCardId,
          settings: JSON.parse(JSON.stringify(settings)), api: JSON.parse(JSON.stringify(ui.api)), cloudReady: cloudReady(),
          usage: JSON.parse(JSON.stringify(state.usage || { totalTokens: 0 })),
          contour: contourInfo(), motion: app.getAttribute("data-motion"),
          theme: settings.theme, resolvedTheme: themeNow.mode, seed: themeNow.seed, seedMode: settings.seedMode,
          seedName: themeNow.seedName, wallpaperSeed: nativeTheme.seed, wallpaperAvailable: wallpaperSeedAvailable(),
          paletteBg: themeNow.palette && themeNow.palette.vars ? themeNow.palette.vars["--m-bg"] : "",
          paletteLightBg: themeNow.palette && themeNow.palette.vars ? themeNow.palette.vars["--m-light-bg"] : "",
          paletteAccent: themeNow.palette && themeNow.palette.vars ? themeNow.palette.vars["--m-accent"] : "",
          surface: surfaceColor(themeNow.mode), styleDefault: state.styleDefault,
          systemBars: window.__MOCK_SYSTEM_BARS__ || null, chrome: window.__MOCK_CHROME__ || null,
          lastStats: ui.lastStats ? JSON.parse(JSON.stringify(ui.lastStats)) : null,
          inputDisabled: input.disabled, composerHidden: composer.hidden,
          modalTitle: modalTitle.textContent, bootHidden: bootScreen.classList.contains("is-hidden"),
          modeLoading: modeSwitch.busy, modeLoaderPercent: Math.round(modeSwitch.shown)
        };
      },
      send: function (text) { input.value = text; autoGrow(); sendMessage(); },
      sendDirect: function (text) { sendMessage(text); },
      cancel: cancelGeneration,
      switchMode: switchMode,
      setStyle: function (s) { setStyle(s, { persist: false }); },
      openSettings: function () { openSettings(); },
      openModelLibrary: function () { openModelLibrary(); },
      switchModel: switchModel,
      downloadModel: startModelDownload,
      readModelLibrary: readModelLibrary,
      openApi: function () { openApiModal(); },
      openCharacterEditor: function (id) { openCardEditor(id || null); },
      newChat: function () { var sc = currentScope(); if (sc) newChat(sc); },
      openDrawer: openDrawer,
      closeDrawer: closeDrawer,
      selectSession: selectSession,
      deleteSession: deleteSession,
      openCard: openCard,
      showTavernHome: showTavernHome,
      importRawCard: function (raw) { return importRawCard(raw, "test"); },
      seedChat: function () { seedChatQA(); updateScreen(); },
      seedCards: function () { seedCardsQA(); state.mode = "tavern"; updateScreen(); },
      setUsageTokens: function (n) { state.usage.totalTokens = Math.max(0, Math.floor(Number(n) || 0)); saveState(); refreshContours(); if (ui.modal === "settings") openSettings(true); },
      setCardAvatar: function (url) {
        // Used by the card editor preview: sets the avatar on the draft.
        var target = ui.avatarTarget;
        if (target && target.apply) { target.apply(String(url || "")); return true; }
        return false;
      },
      saveCardEditor: function () {
        var b = modalBody.querySelector(".modal-actions .btn-main");
        if (b) { b.click(); return true; }
        return false;
      },
      getMemories: function (scope) { return JSON.parse(JSON.stringify(memoriesForScope(scope || currentScope() || "chat"))); },
      getSearchQueries: function (text, cardName) { return TK.buildSearchQueries({ text: text, cardName: cardName || "" }); },
      setMotion: function (m) { setMotionMode(m, {}); },
      setTheme: function (m) { setThemeMode(m, { refreshModal: false }); },
      setSeed: function (seed, mode) { setSeed(seed, mode || "manual", { refreshModal: false }); },
      setWebSearch: function (v) { applyWebSearch(!!v, true); },
      setUnrestricted: function (v) { applyUnrestricted(!!v, true); },
      setSoundEnabled: function (v) { applySoundEnabled(!!v, true); },
      cycleTheme: cycleTheme,
      pushNativeTheme: function (info) { window.__DSHGO_NATIVE_THEME__(info); },
      hideBoot: function () { bootScreen.classList.add("is-hidden"); bootScreen.style.display = "none"; },
      closeModal: closeModal,
      completeConfirm: function () { var b = modalBody.querySelector(".modal-actions .btn-main"); if (b) b.click(); }
    };
  }

  // ------------------------------------------------------------------
  // Init
  // ------------------------------------------------------------------
  function init() {
    app.setAttribute("data-engine", "idle");
    app.setAttribute("data-motion", settings.motionMode === "eco" ? "eco" : "lively");
    readNativeTheme();
    applyTheme({ refreshModal: false });
    applyChatBg();
    // Sync the decoder-level refusal guard with the saved setting.
    try { if (bridge && typeof bridge.setUnrestricted === "function") bridge.setUnrestricted(!!settings.unrestricted); } catch (e) {}
    try { if (bridge && typeof bridge.setSoundEnabled === "function") bridge.setSoundEnabled(soundEnabled()); } catch (e) {}
    initTopoMotion();
    setStyle(state.style, { persist: false });
    // Cold start straight into 终末地 is the "开机进入桌面" cue.
    if (state.style === "endfield") playSfx("boot");
    bindEvents();
    updateViewport();
    syncEngineFromBridge();
    updateScreen();
    autoGrow();
    setTimeout(function () {
      bootScreen.classList.add("is-hidden");
      setTimeout(function () { bootScreen.style.display = "none"; }, 520);
    }, 280);
    try {
      // If a downloaded model was removed outside the app, fall back to the
      // always-available built-in one instead of booting into an error state.
      var bootLib = readModelLibrary();
      if (bootLib && bootLib.models && settings.modelId !== "qwen3.5-0.8b") {
        var picked = null;
        for (var bi = 0; bi < bootLib.models.length; bi++) if (bootLib.models[bi].id === settings.modelId) picked = bootLib.models[bi];
        if (!picked || !picked.ready) { settings.modelId = "qwen3.5-0.8b"; saveState(); }
      }
      callLoadModel(settings.modelId);
    }
    catch (e) { engine.state = "error"; engine.error = "无法唤醒本地引擎"; updateHeader(); }
    if (settings.apiEnabled) {
      ui.api.state = "starting"; ui.api.port = settings.apiPort; ui.api.allowLan = settings.apiLan;
      updateApiIndicators();
      try { bridge.startApi(settings.apiPort, settings.apiLan, settings.unrestricted); }
      catch (e) { ui.api.state = "error"; ui.api.error = String(e.message || e); updateApiIndicators(); }
    }
    updateHeader();
    updateRibbonAndComposer();
    refreshContours();
    if (IS_MOCK) {
      installTestHooks();
      var qa = "";
      try { qa = new URLSearchParams(location.search).get("qa") || ""; } catch (e) {}
      if (qa) setTimeout(function () { try { runQA(qa); } catch (e) { if (window.console) console.error(e); } }, 220);
    }
  }

  init();
})();
