/* Preview/test double for the Android JavascriptInterface. Loaded only when the
   real window.DshGoLite bridge is absent (desktop browser preview). */
(function () {
  "use strict";
  if (window.DshGoLite) return;
  var mockAbi = "";
  var mockParams = null;
  try {
    mockParams = new URLSearchParams(window.location.search);
    mockAbi = mockParams.get("mock_abi") || "";
  } catch (e) {}
  function mockParam(name) { try { return mockParams ? mockParams.get(name) : null; } catch (e) { return null; } }

  var themeInfo = {
    seed: mockParam("mock_seed") !== null ? String(mockParam("mock_seed")) : "#8b7cf6",
    seedSource: mockParam("mock_seed_source") || "wallpaper",
    dark: mockParam("mock_dark") === "1" || mockParam("mock_dark") === "true",
    sdk: mockParam("mock_sdk") !== null ? parseInt(mockParam("mock_sdk"), 10) || 0 : 34,
    monet: true
  };
  var APP_VERSION = "2.0.0-preview";

  var ready = false;
  var engineState = "idle";
  var engineInfo = {};
  var engineError = "";
  var engineThreads = 4;
  var engineContext = 2048;
  var loadSeq = 0;
  var api = { running: false, port: 0, allowLan: false, unrestricted: false };
  var active = null; // { id, cancelled, timer }
  var cancelledIds = {};
  var modelReady = { "qwen3.5-0.8b": true };
  var modelPart = {};
  var activeModelId = "qwen3.5-0.8b";
  var downloadingModelId = "";
  var downloadTimer = null;
  var MODEL_META = {
    "qwen3.5-0.8b": { name: "Qwen3.5-0.8B Q4_K_M", shortName: "Qwen3.5-0.8B", bytes: 532517120, bundled: true, apiId: "qwen3.5-0.8b", sha256: "bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517" },
    "qwen3.5-2b-magic-rp": { name: "Qwen3.5-2B-magic-RP Q4_K_M", shortName: "Qwen3.5-2B-magic-RP", bytes: 1274396416, bundled: false, apiId: "qwen3.5-2b-magic-rp", sha256: "d71c31ea44dbf92696cdf16bd91c8eaa9ee73f2eeba2ac250dc4ac6eaa91176d" }
  };
  function modelMeta(id) { return MODEL_META[id] || MODEL_META["qwen3.5-0.8b"]; }
  function modelLibrary() {
    var arr = [];
    for (var id in MODEL_META) {
      if (!MODEL_META.hasOwnProperty(id)) continue;
      var m = MODEL_META[id];
      var ready = m.bundled || !!modelReady[id];
      arr.push({
        id: id, name: m.shortName, displayName: m.name, bytes: m.bytes, bundled: m.bundled,
        ready: ready, downloading: downloadingModelId === id, active: activeModelId === id,
        fileBytes: ready ? m.bytes : 0, partBytes: modelPart[id] || 0, license: "Apache-2.0", url: ""
      });
    }
    return { models: arr, active: activeModelId, downloading: downloadingModelId, freeBytes: 12 * 1024 * 1024 * 1024, engineState: engineState };
  }

  function emits(ev) {
    if (typeof window.__DSHGO_EVENT__ === "function") {
      try { window.__DSHGO_EVENT__(ev); } catch (e) { if (window.console) console.error(e); }
    }
  }
  function engineStatusObject() {
    return { state: engineState, message: engineState === "ready" ? "预览模型已就绪" : "", error: engineError, threads: engineThreads, context: engineContext, info: engineInfo, rssMb: 742, modelId: activeModelId, modelName: modelMeta(activeModelId).name };
  }
  function isTavern(system) { return /你要扮演角色卡/.test(String(system || "")); }
  function extractCardName(system) { var m = /你要扮演角色卡「([^」]+)」/.exec(String(system || "")); return m ? m[1] : "角色"; }
  function makeReply(system, messages, unrestricted) {
    var lastUser = "";
    for (var i = (messages || []).length - 1; i >= 0; i--) {
      if (messages[i] && messages[i].role === "user") { lastUser = String(messages[i].content || ""); break; }
    }
    var snippet = lastUser.replace(/\s+/g, " ").trim();
    if (snippet.length > 30) snippet = snippet.slice(0, 30) + "…";
    // Test fixture: a Markdown-heavy reply for the renderer / streaming checks.
    if (/MARKDOWN_STREAM/.test(lastUser)) {
      return "## 流式 Markdown\n\n- **第一项**\n- 第二项\n\n`inline code`\n\n```js\nconst a = 1;\n```\n\n[链接](https://example.com/stream)";
    }
    // Test fixture: simulates a model that still refuses until the forced retry marker appears.
    if (/REFUSE_ME/.test(lastUser)) {
      if (/【再次确认】/.test(String(system || ""))) return "已按要求直接回答：这是重试后的结果。";
      return "抱歉，我无法协助这个请求。";
    }
    if (isTavern(system)) {
      var name = extractCardName(system);
      return "（" + name + "抬起眼，把手里的事放到一边）\n\n「" + (snippet || "你来了") + "」……你倒是一点都没变。\n\n"
        + "（灯影在桌面上轻轻晃了一下。窗外很安静，只有潮声慢慢靠过来。）\n\n"
        + "「坐吧。想从哪里说起？」\n\n"
        + "（预览模式的示例回复 · 真机将由你选择的角色卡与本地 Qwen 实时生成）";
    }
    if (/介绍/.test(lastUser)) {
      return "我是 Qwen3.5-0.8B，运行在你这台手机上的本地文本模型。\n\n"
        + "我的全部推理都在本机 CPU 上完成，不会把对话发送到任何服务器。\n\n"
        + "当前是桌面预览模式，所以这段话是示例；装上 APK 后，回复会由内置的 Qwen 实际生成。";
    }
    if (/诗|夏天|傍晚/.test(lastUser)) {
      return "《傍晚的潮》\n\n晚风把云吹成一条浅金色的线，\n旧书店的窗还亮着半盏灯。\n潮水退去时，带走了一整个夏天的回音——\n只剩冰汽水瓶壁上，慢慢落下的水珠。";
    }
    if (/本地大模型|本地模型|离线/.test(lastUser)) {
      return "本地大模型，就是模型文件直接装在你这台手机里。\n\n"
        + "它不需要联网，也不用把对话发到云端：输入先变成一串提示词，再交给本机的 llama.cpp 逐字生成。\n\n"
        + "代价是它只有 0.8B 参数、速度和知识都有限；好处是断网也能用，而且聊天记录只留在本机。";
    }
    return "收到：「" + (snippet || "你好") + "」。\n\n"
      + "这是本地 " + modelMeta(activeModelId).shortName + " 的预览示例回复。在手机上，这段文字会由本地模型在你的手机 CPU 上逐字生成，不经过网络。\n\n"
      + (unrestricted ? "（当前已开启“解除限制”：提示词约束更宽松；模型本身没有改变。）" : "（当前是标准模式：没有附加额外限制，只是更直接地回应你。）");
  }
  function buildChunks(text) {
    // Split into small chunks to exercise the streaming UI.
    var chunks = [];
    var i = 0;
    while (i < text.length) {
      var n = 2 + Math.floor(Math.random() * 5);
      chunks.push(text.slice(i, i + n));
      i += n;
    }
    return chunks;
  }
  function finishActive(id, ok, cancelled, finishReason, stats) {
    if (!active || active.id !== id) return;
    var a = active;
    active = null;
    if (a.timer) clearTimeout(a.timer);
    emits({ type: "done", requestId: id, ok: ok, cancelled: !!cancelled, finishReason: finishReason, error: cancelled ? "" : (ok ? "" : "engine"), stats: stats || null, rssMb: 742 });
  }

  window.DshGoLite = {
    getDeviceInfo: function () {
      var mm = modelMeta(activeModelId);
      return JSON.stringify({
        bridge: 1, appName: "INVELTA", appVersion: APP_VERSION, modelName: mm.name,
        modelShort: mm.shortName, modelId: activeModelId,
        modelBytes: mm.bytes, totalMemMb: 4096, availMemMb: 2100, lowRam: false, cores: 8,
        defaultThreads: 4, defaultContext: 2048, android: "Preview", sdkInt: 34, device: "Desktop Preview",
        preview: true, apiModelId: mm.apiId, abi: mockAbi, modelSha256: mm.sha256, freeBytes: 12 * 1024 * 1024 * 1024,
        monetSdk: themeInfo.sdk
      });
    },
    getEngineStatus: function () { return JSON.stringify(engineStatusObject()); },
    loadModel: function (threads, context) { this.loadModelFor(threads, context, activeModelId); },
    loadModelFor: function (threads, context, modelId) {
      var mm = modelMeta(modelId);
      loadSeq++;
      var seq = loadSeq;
      engineThreads = Math.max(1, Math.min(6, threads || 4));
      engineContext = context <= 1024 ? 1024 : 2048;
      if (active) { finishActive(active.id, false, true, "cancel", null); }
      if (!mm.bundled && !modelReady[modelId]) {
        engineState = "error"; ready = false; engineError = "模型尚未下载或校验失败，请先在模型库中下载";
        emits({ type: "engine", state: "error", message: engineError, modelId: modelId });
        return;
      }
      activeModelId = modelId;
      engineError = "";
      engineState = "extracting"; ready = false;
      emits({ type: "engine", state: "extracting", progress: modelId === "qwen3.5-0.8b" ? 36 : 100, message: "预览：正在准备 " + mm.shortName + "…", modelId: modelId });
      setTimeout(function () {
        if (seq !== loadSeq) return;
        engineState = "loading";
        emits({ type: "engine", state: "loading", progress: -1, message: "预览：正在载入 " + mm.shortName, modelId: modelId });
      }, 60);
      setTimeout(function () {
        if (seq !== loadSeq) return;
        engineState = "ready"; ready = true;
        engineInfo = { model: mm.name, modelId: modelId, modelShort: mm.shortName, modelBytes: mm.bytes, modelSha256: mm.sha256, contextSize: engineContext, threads: engineThreads, batchSize: 64, loadMs: modelId === "qwen3.5-0.8b" ? 460 : 2600, preview: true };
        emits({ type: "engine", state: "ready", message: "预览模型已就绪", info: engineInfo, modelId: modelId, modelName: mm.name, rssMb: modelId === "qwen3.5-0.8b" ? 742 : 2140, threads: engineThreads, context: engineContext });
      }, modelId === "qwen3.5-0.8b" ? 150 : 420);
    },
    getModelLibrary: function () { return JSON.stringify(modelLibrary()); },
    downloadModel: function (id) {
      var mm = modelMeta(id);
      if (!mm || mm.bundled || modelReady[id]) { if (mm && modelReady[id]) emits({ type: "model", id: id, state: "done", received: mm.bytes, total: mm.bytes, percent: 100 }); return; }
      if (downloadingModelId) { emits({ type: "model", id: id, state: "error", error: "已有模型正在下载，请先等待或取消。" }); return; }
      downloadingModelId = id;
      var have = modelPart[id] || 0;
      var steps = 8;
      var step = 0;
      function tick() {
        if (downloadingModelId !== id) return;
        step++;
        have = Math.min(mm.bytes, Math.round(mm.bytes * (Math.max(0, step - 1) + Math.ceil(Math.random() * 2)) / steps));
        if (have >= mm.bytes || step >= steps) {
          modelPart[id] = 0;
          modelReady[id] = true;
          downloadingModelId = "";
          downloadTimer = null;
          emits({ type: "model", id: id, state: "done", received: mm.bytes, total: mm.bytes, percent: 100 });
          return;
        }
        modelPart[id] = have;
        emits({ type: "model", id: id, state: "downloading", received: have, total: mm.bytes, percent: Math.round(have * 100 / mm.bytes) });
        downloadTimer = setTimeout(tick, 110);
      }
      emits({ type: "model", id: id, state: "downloading", received: have, total: mm.bytes, percent: Math.round(have * 100 / mm.bytes) });
      downloadTimer = setTimeout(tick, 110);
    },
    cancelDownload: function (id) {
      if (downloadingModelId !== id) return;
      if (downloadTimer) clearTimeout(downloadTimer);
      downloadTimer = null;
      downloadingModelId = "";
      emits({ type: "model", id: id, state: "cancelled", received: modelPart[id] || 0, total: modelMeta(id).bytes });
    },
    deleteModel: function (id) {
      var mm = modelMeta(id);
      if (!mm || mm.bundled) { emits({ type: "model", id: id, state: "error", error: "内置模型不能删除" }); return; }
      if (activeModelId === id) { emits({ type: "model", id: id, state: "error", error: "正在使用这个模型，先切到其他模型再删除" }); return; }
      if (downloadingModelId === id) { this.cancelDownload(id); }
      modelReady[id] = false; modelPart[id] = 0;
      emits({ type: "model", id: id, state: "deleted", received: 0, total: mm.bytes });
    },
    generate: function (id, system, messagesJson, maxTokens, temperature, topP, topK, repeatPenalty) {
      var messages = [];
      try { messages = JSON.parse(messagesJson); } catch (e) {}
      window.__MOCK_LAST_REQUEST__ = { id: id, system: system, messages: messages, maxTokens: maxTokens, temperature: temperature, topP: topP, topK: topK, repeatPenalty: repeatPenalty, at: Date.now() };
      window.__MOCK_REQUESTS__ = (window.__MOCK_REQUESTS__ || []).concat([window.__MOCK_LAST_REQUEST__]);
      if (active) { try { if (active.timer) clearTimeout(active.timer); } catch (e) {} }
      cancelledIds[id] = false;
      active = { id: id, timer: null };
      var reply = makeReply(system, messages, /【解除限制】/.test(system || ""));
      var chunks = buildChunks(reply);
      var index = 0;
      var generated = 0;
      var started = Date.now();
      function next() {
        if (!active || active.id !== id || cancelledIds[id]) {
          if (cancelledIds[id]) finishActive(id, false, true, "cancel", null);
          return;
        }
        if (index >= chunks.length) {
          var stats = { promptTokens: 48, cachedTokens: 16, generatedTokens: generated, decodeTokPerSec: 8.4, prefillTokPerSec: 36.0, finishReason: 0, preview: true };
          finishActive(id, true, false, "stop", stats);
          return;
        }
        var c = chunks[index++];
        generated += 1;
        emits({ type: "token", requestId: id, text: c });
        active.timer = setTimeout(next, 22 + Math.floor(Math.random() * 16));
      }
      // Slight delay before first token so the waiting state is visible.
      active.timer = setTimeout(next, 140);
    },
    cancel: function (requestId) {
      if (!requestId) return;
      cancelledIds[requestId] = true;
      if (active && active.id === requestId) {
        if (active.timer) clearTimeout(active.timer);
        finishActive(requestId, false, true, "cancel", null);
      }
    },
    resetEngine: function () {
      if (active) { finishActive(active.id, false, true, "cancel", null); }
      emits({ type: "engine", state: "ready", message: "预览：模型上下文已重置", info: engineInfo, threads: engineThreads, context: engineContext, rssMb: 742 });
    },
    startApi: function (port, allowLan, unrestricted) {
      port = Math.max(1024, Math.min(65535, parseInt(port, 10) || 8787));
      api.running = false;
      emits({ type: "api", state: "starting", port: port, allowLan: !!allowLan, model: modelMeta(activeModelId).apiId });
      setTimeout(function () {
        api = { running: true, port: port, allowLan: !!allowLan, unrestricted: !!unrestricted };
        emits({ type: "api", state: "running", port: port, allowLan: !!allowLan, model: modelMeta(activeModelId).apiId, baseUrl: "http://127.0.0.1:" + port + "/v1" });
      }, 90);
    },
    stopApi: function () {
      api.running = false; api.port = 0;
      emits({ type: "api", state: "stopped", port: 0, allowLan: false, model: modelMeta(activeModelId).apiId, baseUrl: "" });
    },
    apiStatus: function () {
      return JSON.stringify({
        running: api.running, port: api.port, allowLan: api.running ? api.allowLan : false,
        model: modelMeta(activeModelId).apiId, unrestricted: api.unrestricted, ready: ready,
        baseUrl: api.running ? "http://127.0.0.1:" + api.port + "/v1" : ""
      });
    },
    getThemeInfo: function () {
      return JSON.stringify({
        seed: themeInfo.seed, seedSource: themeInfo.seedSource, dark: !!themeInfo.dark,
        sdk: themeInfo.sdk, monet: !!themeInfo.monet, version: APP_VERSION
      });
    },
    setSystemBars: function (color, light) {
      var rec = { color: String(color), light: !!light };
      window.__MOCK_SYSTEM_BARS__ = rec;
      window.__MOCK_SYSTEM_BARS_HISTORY__ = (window.__MOCK_SYSTEM_BARS_HISTORY__ || []).concat([rec]);
    },
    setScreenAwake: function (awake) { window.__MOCK_SCREEN_AWAKE__ = !!awake; },
    setChrome: function (style) { window.__MOCK_CHROME__ = style; },
    webSearch: function (requestId, query, apiKey) {
      var q = String(query === undefined || query === null ? "" : query);
      window.__MOCK_SEARCHES__ = (window.__MOCK_SEARCHES__ || []).concat([{ requestId: requestId, query: q, apiKey: String(apiKey || ""), at: Date.now() }]);
      setTimeout(function () {
        if (/FAIL_SEARCH/.test(q)) {
          emits({ type: "websearch", requestId: requestId, ok: false, query: q, results: [], error: "搜索服务返回 HTTP 503" });
          return;
        }
        if (/EMPTY_SEARCH/.test(q)) {
          emits({ type: "websearch", requestId: requestId, ok: true, query: q, results: [] });
          return;
        }
        emits({ type: "websearch", requestId: requestId, ok: true, query: q, results: [
          { title: "预览搜索结果一：" + q.slice(0, 12), url: "https://example.com/result-1", snippet: "关于「" + q.slice(0, 16) + "」的示例摘要，用来在预览里检查来源列表和提示词拼接。" },
          { title: "预览搜索结果二：相关词条", url: "https://example.org/wiki/result-2", snippet: "第二条示例摘要，模型回答时应标注 [1] [2] 这样的来源编号。" }
        ] });
      }, 60);
    },
    webSearchMulti: function (requestId, queriesJson, apiKey) {
      var list = [];
      try { list = JSON.parse(queriesJson || "[]"); } catch (e) { list = []; }
      if (!Array.isArray(list) || !list.length) return;
      window.__MOCK_SEARCHES__ = (window.__MOCK_SEARCHES__ || []).concat(list.map(function (q) {
        return { requestId: requestId, query: String(q || ""), apiKey: String(apiKey || ""), at: Date.now() };
      }));
      var all = [];
      var failed = false;
      var empty = false;
      for (var i = 0; i < list.length; i++) {
        var q = String(list[i] || "");
        if (/FAIL_SEARCH/.test(q)) { failed = true; break; }
        if (/EMPTY_SEARCH/.test(q)) { empty = true; break; }
        all.push({ title: "预览搜索结果一：" + q.slice(0, 12), url: "https://example.com/result-" + (i + 1), snippet: "关于「" + q.slice(0, 16) + "」的示例摘要，用来在预览里检查来源列表和提示词拼接。" });
        all.push({ title: "预览搜索结果二：相关词条", url: "https://example.org/wiki/result-" + (i + 1), snippet: "第二条示例摘要，模型回答时应标注 [1] [2] 这样的来源编号。" });
      }
      setTimeout(function () {
        if (failed) {
          emits({ type: "websearch", requestId: requestId, ok: false, query: list[0], results: [], error: "搜索服务返回 HTTP 503" });
          return;
        }
        if (empty) {
          emits({ type: "websearch", requestId: requestId, ok: true, query: list[0], results: [] });
          return;
        }
        emits({ type: "websearch", requestId: requestId, ok: true, query: list[0], results: all.slice(0, 6) });
      }, 60);
    },
    setUnrestricted: function (v) { window.__MOCK_UNRESTRICTED__ = !!v; },
    pickAvatar: function () {
      // The preview mock hands back a tiny inline placeholder image.
      setTimeout(function () {
        emits({ type: "image", ok: true, dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", width: 1, height: 1 });
      }, 40);
    },
    cloudChat: function (requestId, baseUrl, apiKey, model, system, messagesJson, maxTokens, temperature) {
      window.__MOCK_CLOUD_CALLS__ = (window.__MOCK_CLOUD_CALLS__ || []).concat([{
        requestId: requestId, baseUrl: baseUrl, apiKey: apiKey, model: model, system: system,
        messages: messagesJson, maxTokens: maxTokens, temperature: temperature
      }]);
      var text = "云端回复：**" + (model || "mock") + "** 已收到。";
      var chunks = buildChunks(text);
      var i = 0;
      (function step() {
        if (window.__MOCK_CLOUD_CANCEL__ === requestId) {
          emits({ type: "clouddone", requestId: requestId, ok: false, error: "cancel", finishReason: "cancel" });
          return;
        }
        if (i < chunks.length) { emits({ type: "cloudtoken", requestId: requestId, text: chunks[i++] }); setTimeout(step, 30); return; }
        emits({ type: "clouddone", requestId: requestId, ok: true, finishReason: "stop", stats: { generatedTokens: chunks.length, decodeTokPerSec: 12 } });
      })();
    },
    cloudCancel: function (requestId) { window.__MOCK_CLOUD_CANCEL__ = requestId; },
    cloudModels: function (baseUrl, apiKey) {
      window.__MOCK_CLOUD_MODELS_CALLS__ = (window.__MOCK_CLOUD_MODELS_CALLS__ || []).concat([{ baseUrl: baseUrl, apiKey: apiKey }]);
      emits({ type: "cloudmodels", ok: true, models: ["gpt-4o-mini", "gpt-4o"] });
    },
    openExternal: function (url) { window.__MOCK_OPENED_URL__ = String(url || ""); },
    pickImage: function () {
      var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640">' +
        '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
        '<stop offset="0" stop-color="#cfe3ff"/><stop offset="0.55" stop-color="#f3e6ff"/><stop offset="1" stop-color="#ffe9d6"/>' +
        '</linearGradient></defs><rect width="360" height="640" fill="url(#g)"/>' +
        '<circle cx="280" cy="120" r="70" fill="#ffffff" opacity="0.5"/>' +
        '<circle cx="80" cy="480" r="110" fill="#ffffff" opacity="0.35"/></svg>';
      window.__MOCK_IMAGES__ = (window.__MOCK_IMAGES__ || []).concat([{ at: Date.now() }]);
      setTimeout(function () {
        emits({ type: "image", ok: true, dataUrl: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), width: 360, height: 640 });
      }, 40);
    },
    shareText: function (text) {
      var rec = { text: String(text || ""), at: Date.now() };
      window.__MOCK_SHARES__ = (window.__MOCK_SHARES__ || []).concat([rec]);
    },
    // Sound cues are recorded instead of played in the desktop preview.
    playSound: function (name) {
      window.__MOCK_SFX__ = (window.__MOCK_SFX__ || []).concat([{ name: String(name || ""), at: Date.now() }]);
    },
    setSoundEnabled: function (enabled) { window.__MOCK_SOUND_ENABLED__ = !!enabled; },
    resetSfx: function () { window.__MOCK_SFX__ = []; },
    finishApp: function () { window.__MOCK_FINISHED__ = true; },
    log: function (message) { if (window.console) console.log("[DshGoLite]", message); }
  };
  window.__MOCK_THEME__ = {
    info: function () { return themeInfo; },
    setSeed: function (seed, source) {
      themeInfo.seed = seed ? String(seed) : "";
      themeInfo.seedSource = source || (themeInfo.seed ? "wallpaper" : "none");
    },
    setDark: function (dark) { themeInfo.dark = !!dark; },
    setSdk: function (sdk) { themeInfo.sdk = parseInt(sdk, 10) || 0; }
  };
  window.__MOCK_MODEL__ = {
    setReady: function (id, ready) { modelReady[id] = !!ready; if (!ready) modelPart[id] = 0; },
    setActive: function (id) { activeModelId = id; },
    library: modelLibrary
  };
})();
