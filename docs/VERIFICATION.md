# 验证记录

日期：2026-12-20（Asia/Shanghai；v0.7.0 起各版本均于当日追加）  
项目：INVELTA v2.0.0（WebView → GeckoView）  
结论先行：**协议、提示词预算、卡片导入、前端交互（含 Markdown 渲染与流式重排）、联网搜索（Tavily）/解除限制重试、消息操作行、长对话分页、多会话对话记录、界面音效触发与 APK 静态结构均通过自动测试；但没有在 Android 真机或模拟器上安装运行过，APK 的实际推理/端口/WebView/联网/分享/Markdown/MediaPlayer 播放表现仍需真机验证。**

## 1. 环境

| 项目 | 版本 / 说明 |
| --- | --- |
| OS | Windows 11 x64 |
| JDK | 21.0.8（javac / keytool；源码按 `-source 8 -target 8` 编译） |
| Android SDK | `D:\android-sdk`；build-tools 35.0.0；platform android-35 |
| d8 / aapt2 / zipalign / apksigner | SDK build-tools 35.0.0 |
| 浏览器 | Microsoft Edge 159，headless，CDP 9333 |
| Flutter / Dart（仅上游试编） | Flutter 3.47.7 / Dart 3.13.5；上游源码取自 AtomGit 镜像（v2.1.1 提交 `19fe13d`） |
| Node | 26.x（`node --check` / E2E / 单元测试） |
| Python | 3.13 32-bit（Pillow；图标生成 / package / verify） |
| 设备 | **没有连接 Android 设备**（`adb devices` 为空）；无模拟器 |

## 2. 产物

| 项 | 值 |
| --- | --- |
| APK | `dist/INVELTA-v2.0.0-arm32-arm64.apk` |
| APK 大小 | **676,189,514 bytes**（644.9 MiB） |
| APK SHA-256 | `27c9bee01b8f688605726d04160fd7e412fc6e2df8a5f511d9619ba960e15116` |
| 包名 | `com.dshgo.lite`（与旧版一致，可直接覆盖升级） |
| versionCode / versionName | `24` / `2.0.0` |
| 应用名 | `INVELTA`（`application-label:'INVELTA'`） |
| minSdk / targetSdk | 26 / 34 |
| 声明权限 | 只有 `android.permission.INTERNET`（可选 API 端口、模型下载与联网搜索） |
| 原生 ABI | **`arm64-v8a` + `armeabi-v7a`**（通用） |
| 签名 | 本地自签名证书 `CN=DSH Go Lite, OU=Local Build, O=DSH Go Lite, L=Local, ST=Local, C=CN`（沿用旧证书以保证覆盖升级）；RSA-2048；v2 + v3 通过；证书 SHA-256 `1750614e37d1e2f731ac9f862488ddbb2f0079d78a7a14341a1297109ffaf512` |
| GGUF（APK 内） | `assets/model/qwen3.5-0.8b-q4_k_m.gguf`；532,517,120 B；**ZIP_STORED**；SHA-256 `bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517` |
| ChatLM GGUF（v1.9 已移除） | 无；`assets/model/` 只有 Qwen GGUF 一个条目，DEX 不含 `chatlm-mini-chinese-0.2b` 与 `buildText2Text`，`app.js` 模型目录也不再列出该模型 |
| 原生库 arm64（APK 内） | `lib/arm64-v8a/libstarbell.so`；**5,200,416 B**；SHA-256 `92db9de947ad7dca11606298b6e473b12e97faf125c7c27be3af96cb20052e8b`（v1.9 用 NDK 28.2 / CMake 3.22.1 增量重编译，移除 T5 encoder-decoder 路径；解码层拒绝拦截保留） |
| 原生库 armv7（APK 内） | `lib/armeabi-v7a/libstarbell.so`；**3,700,680 B**；SHA-256 `d3d86eba92120cdc8ba7ac018b8da3d3c7f18331665c03d0780f4f5cce55cb9a`；ELF32 / ARM / DYN；6 个 JNI 导出（v1.9 重新编译，无 T5 路径） |
| 界面音效（v1.8） | `assets/sfx/boot.mp3` 71,052 B、`lock.mp3` 50,990 B、`power.mp3` 74,500 B；均为真正的 MPEG-1 Layer III（44.1 kHz / 96 kbps），共约 190 KB；DEX 白名单 `sfx/boot.mp3` / `sfx/lock.mp3` / `sfx/power.mp3` |
| 预览夹具 | `mock-bridge.js` 与 `preview-cards.js` **不打包进 APK**；APK 内所有 JS/HTML/CSS/JSON 资源中不存在“晚潮 / 陈放 / qa-* / mock-bridge / preview-cards”等字样 |
| 界面资源（v1.2） | `style.css`、`theme.css`（Monet 主题 + 共用组件 + 简约留白）、`endfield.css`（终末地风格）、`app.js`、`tavern.js`、`monet.js`、`index.html`、`topo-contours.svg`、`topo-lines.js`、`brand-icon.png`、`fonts/dsh-sans-sc.woff2`、`fonts/dsh-tech.woff2` 随 APK 打包；`refresh.css` 与 `glass.css` 不再打包；`index.html` 默认 `data-style="endfield"`，内联图标 40 个（`i-speak` 已移除）；v1.1 的对话记录抽屉（`drawer-root` / `drawer-list` / `btn-drawer-new`）、`tabbar-settings`「设置」、`chat.sessions` 多会话；v1.2 的聊天背景（`.has-chat-bg` / `--chat-bg-image` / `--chat-bg-scrim`、`pickChatBg` / `onImageEvent` / `applyChatBg`）、酒馆空态隐藏 `.panel-heading`；**v1.3 新增 `markdown.js`（`InveltaMarkdown.render` / `escapeHtml` / `safeUrl`，在 `app.js` 之前加载），`app.js` 的 `fillBubble` / 流式重排 / `openMarkdownLink`，`style.css` 的 `.md-*` 样式**；DEX 含 `onShowFileChooser`、`pickImage`、`encodeImageFromUri`、`shareText`，不再含 `TextToSpeech` / `stopSpeak` / `bing.com` |
| 图标资源 | `res/drawable/ic_launcher_background.xml`（暗色矢量底）+ `res/drawable-nodpi/ic_launcher_foreground.png`（莫比乌斯环前景）+ `ic_launcher_monochrome.png`（Android 13 单色层）+ 各密度 `mipmap-*/ic_launcher.png`、`ic_launcher_round.png`；源自 `scripts/icon-source.png` |
| 资源许可 | `assets/licenses/` 含 OFL 字体、`RemixIcon-LICENSE.txt`（Apache-2.0）与模型许可说明 |
| resources.arsc | **ZIP_STORED（未压缩）**，本地头数据 4 字节对齐；Android 11+ 安装要求 |

`dist/INVELTA-v1.3.0-arm32-arm64.apk.sha256` 为 sha256sum 兼容格式；`dist/*.idsig` 是 apksigner 自动生成的 v4 辅助签名文件，可忽略。旧 v1.2.0 及更早产物归档在 `D:\dsh-go-work\old-dist`。C 盘空间不足，仓库 `dist` 是指向 `D:\dsh-go-work\dist-v070` 的 NTFS junction（目录名沿用 v0.7.0 时创建的名字），APK 实体在 D 盘，从仓库路径访问仍然有效。

## 3. 自动测试结果

全部日志在 `docs/test-results/`。

### 3.1 API 协议（桌面 JVM，假 Generator）— 36 项通过

- 文件：`tests/ApiServerDesktopTest.java`；被测：`app/src/main/java/com/dshgo/lite/ApiServer.java`
- 日志：`docs/test-results/api-server-desktop-test.txt`
- 覆盖：`/health`、`/v1/models`、`/v1/models/{id}`、`/v1/chat/completions` 与别名；非流式结构与 `usage`；SSE role/content/final/`[DONE]`；400/404/405/503 错误；content-parts 拍平、system 合并、解除限制前缀、max_tokens/temperature 转发；OPTIONS CORS、chunked 请求体、停止服务器；**v0.7 新增 5 项：`X-DSHGO-Unrestricted: 0/1` 与 body `unrestricted` 对全局开关的覆盖（含无全局开关的服务器实例）**。
- 环境注意：PowerShell 5.1 下 `java -Dfile.encoding=UTF-8` 要写成 `java "-Dfile.encoding=UTF-8"`，否则会把 `-Dfile` 误解析。
- **没有用真实 JNI / Android `ServerSocket` 执行过 `ApiServer`**；以上使用假 Generator。

### 3.2 提示词预算 / 卡片解析（Node）— 106 项通过

- 文件：`tests/tavern-kit.test.js`；被测：`app/src/main/assets/ui/tavern.js`
- 日志：`docs/test-results/tavern-kit-test.txt`
- 覆盖：`normalizeCard`、1024/2048 预算与裁剪、酒馆系统提示与 `post_history_instructions`、宏替换、PNG `tEXt`/`iTXt`/`zTXt` 与 `ccv3` 优先；v0.5 新增 3 项 `rpStyle` 旁白规则断言；v0.7 新增 15 项：`buildWebBlock` 编号/截断/预算、聊天与酒馆拼接联网资料后的预算、空结果不改提示词、`forced` 只在重试且解除限制时出现；**v1.0 新增 7 项：`buildSearchQuery` 保留整句、去开头客套、压缩空白、纯标点回退、空输入、120 字上限，以及 `buildWebBlock` 标题+摘要渲染**。
- 运行：`node tests\tavern-kit.test.js`

### 3.3 前端端到端（Edge headless + mock bridge）— 361 项断言通过

- 文件：`tests/ui-e2e.mjs`；日志：`docs/test-results/ui-e2e.txt`
- 视口 412×915 mobile；CDP `Runtime.evaluate` 驱动；`mock-bridge.js` 提供假引擎与流式生成。
- 覆盖 23 组场景（v1.1 新增第 22b 组）：
  1. 干净启动：默认终末地风格、两个页签、零预置卡片、零聊天、酒馆空态、无 composer；
  2. 聊天发送、流式气泡、复制、localStorage、重载恢复；
  3. 新对话新开会话（旧对话保留）、starter chips、停止生成；
  4. 假引擎错误 → 错误气泡 → 重试生成；
  5. 假 context 错误 → 自动压缩重试一次；
  6. 解除限制：聊天 system 切换、设置里的开关；
  7. 用户名修改 + 新建空白角色卡，宏替换；
  8. 酒馆标准模式 vs 解除限制；
  9. 重载持久化、`__dshgoBack` 导航、编辑、删除、清理；
  10. JSON 与 PNG 角色卡文件导入、错误文件提示；
  11. **风格切换（两套）**：终末地 → 简约 → 终末地循环；已移除的 `glass` 值回退到终末地；简约下出现底部标签栏、居中标题与菜单按钮（顶栏页签隐藏），标签栏可切换模式并打开设置；终末地下这些元素隐藏；纸白系统栏与信号黄、Monet 强调色、设置里二选一、重载持久化；
  12. 设置改线程 6 / 上下文 1024 → 重新载入 → 实际请求 maxTokens=128；
  13. API 端口：改端口 + LAN + 启动、重载自动启动、解除限制重启、停止；
  14. 无横向溢出、返回导航、`finishApp`；
  15. 低配默认值：`?mock_abi=armeabi-v7a` → 2 线程 / 1024 上下文；
  16. 动效与 token 等高线：省电停动效、灵动在简约风格下的顶部胶囊浮动 / 扫光 / 空态入场 / 状态呼吸灯 / 进度条流光、阈值 9,999 / 10,000、上限步进、持久化；本组固定为简约风格（`forceStyle('plain')`）。
  17. v0.5 莫奈动态取色 / 主题 / 壁纸种子（简约风格）；固定为 plain；断言简约静态面板、白 / 近黑系统栏、主题卡三色块与“助手气泡”文案；
  18. v0.5 Qwen3.5-2B-magic-RP 模型卡 / 采样 / 酒馆旁白（6 项）；
  19. **v0.6 终末地风格与 INVELTA 品牌**：默认 style 与迁移标记、纸白系统栏、文档标题、品牌字标与莫比乌斯品牌图、信号黄令牌、真实顶栏（flex + 1px 底线）、黄色 4px 选中页签、助手左缘线正文块（0px 圆角 + 2px 左边线）、发送按钮切角、深色主题切烟黑且系统栏图标变浅、设置里两套风格实名、终末地专属说明文案。
  20. **v0.7 联网搜索**：开关默认关、点击开启并持久化；检索调用以清洗后的最新用户消息为关键词（去客套与标点、保留整句）；【联网检索】块与 [1][2] 编号注入 system 而不进对话历史；回复下方两条来源与编号、点击调用 `openExternal`；重载后开关与来源保留。
  21. **v0.7 联网搜索回退**：空结果与请求失败都给出 toast 并按纯本地回答（无联网块、无来源）；关掉开关后不再触发搜索；设置里出现两个开关（解除限制、联网搜索）。
  22. **v0.7 解除限制自动重试**：标准模式下 `REFUSE_ME` 拒答原样保留且只请求一次；开启解除限制后同一句先被拒答再带【再次确认】重试一次并显示重试后的答案；普通回答不会触发重试。
  23. **v0.8 消息操作行**：助手消息下渲染 复制 / 赞 / 踩 / 分享 四个图标按钮（朗读按钮与原生 TTS 在 v1.2.0 移除），用户消息没有操作行；赞踩可标记与取消并写入消息；分享把消息文本交给原生分享桥接。
  24. **v1.0 Tavily 设置（插在第 21 组后的 21b）**：设置里出现 Tavily API Key 行，填入 Key 后保存进 settings；开启联网后检索词去掉「请问 / 帮我查一下」与问号、自定义 Key 随请求传给原生桥接。
  25. **v1.1 对话记录（第 22b 组）**：三段式顶栏的三杠按钮打开抽屉；抽屉列出会话（标题取自首条提问）、计数；抽屉内「新对话」新建会话并关闭抽屉、旧会话消息保留；新会话独立存消息；抽屉列出两段并高亮最新；点旧会话切回并渲染其消息；删除会话先弹确认、确认后会话数减一且剩余会话不受影响；刷新后会话与当前选中项保持；终末地风格下三杠按钮同样可用；Esc 关闭抽屉；空的 `#btn-new-chat` 与抽屉「新对话」行为一致。
  26. **v1.2 精简酒馆空态 + 聊天背景（第 23 组）**：空列表时 `.panel-heading` 隐藏、只留一组「还没有角色卡 + 一句说明 + 两个按钮」；设置里出现「聊天背景」，点「选择图片」后 `chatBg` 为真、`#app` 带 `has-chat-bg`、`#panel-chat` 的 `background-image` 为 `data:image`、设置里出现缩略图；刷新后仍生效；点「清除」后恢复无背景。
- 仍在断言里保留的历史检查：DOM 无 `header.topbar` / `rail-contour`；可见文本无 `NODE 01` / `LOCAL ONLY` / `SYSTEM CONFIG`；流式期间 partial text；1–3 句 / 1–3 段提示词；top-k 32 / repeat 1.15。
- 运行：先启动 headless Edge（9333），再执行 `node tests\ui-e2e.mjs`：

  ```powershell
  & 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe' --headless=new --disable-gpu `
    --no-first-run --no-default-browser-check --remote-debugging-port=9333 `
    --user-data-dir=D:\dsh-go-work\edge-profile-dshgo about:blank
  node tests\ui-e2e.mjs
  ```

**局限**：mock bridge 不会真正调用 JNI；Edge 不是 Android System WebView；不覆盖软键盘/安全区/触控手势/真机字体回退；`__dshgoBack` 在 mock 里仅记录 `__MOCK_FINISHED__`。

### 3.4 截图（仅预览，不是真机截图）

- 文件：`tests/ui-shots.mjs`；产物在 `docs/screenshots/`，v1.3 重拍 **29 张 PNG**（25 张手机 + 4 张桌面）：新增 `41-markdown-plain` / `42-markdown-endfield`（Markdown 回复示例，QA 夹具 `seedMarkdownQA()`）；其余截图沿用 v1.2 的布局。
- QA 场景使用 `preview-cards.js` 的“晚潮 / 陈放”演示卡；**该文件与 `mock-bridge.js` 已被构建脚本从 APK 移除**。真实安装后酒馆初始为空。联网搜索截图使用独立 QA 夹具 `seedWebSearchQA()`（示例问题与两条示例来源，只在预览模式触发）；v0.7.1 删除了所有 `style_glass_*` QA 场景。
- `22-contours-motion.gif`（360×800、12 帧）是 v0.4 液态玻璃动效录屏，**未按 v0.5–v0.7.1 重录**（对应风格已移除，仅作历史记录）；目录中的 `e2e-failure.png` 是历史失败现场留档，不是产品截图。
- 截图中的回复是 mock 示例文案；不是 Qwen 真机生成结果，也不是真实搜索结果。

### 3.5 APK 静态验证 — 141 项通过

- 文件：`tests/verify_apk.py`；日志：`docs/test-results/apk-verification.txt`；默认检查 `dist/INVELTA-v1.8.0-arm32-arm64.apk`
- 覆盖：`.sha256` 一致、apksigner v2/v3、zipalign、badging（包名/版本 `versionCode 17 / versionName 1.3.0`、`application-label:'INVELTA'`、minSdk/targetSdk、launcher、两个 ABI、权限唯一）、ZIP 必需与禁止条目、shipped assets 不含演示夹具字样、GGUF ZIP_STORED / 大小 / SHA-256、两个 ABI 的 native lib 哈希与大小、DEX 存在、**resources.arsc ZIP_STORED + 4 字节对齐**、**`style.css` / `theme.css` / `endfield.css` / `brand-icon.png` / `monet.js` / `topo-contours.svg` / `topo-lines.js` / 两款字体已打包且被引用**、**`refresh.css` 与 `glass.css` 不再打包**、**`theme.css` 不含 `data-style="glass"` / `data-style="wechat"` 规则且包含 `data-style="plain"`**、**`RemixIcon-LICENSE.txt` 存在**、**默认 `data-style="endfield"` 且 `endfield.css` 被加载**、**`--ef-action: #fffa00` / `--ef-surface: #ffffff` / `--ef-surface-inverse: #191919` 令牌存在**、**两套风格名（终末地 / 简约）与 `STYLE_LABELS` wired，`STYLE_IDS` / `STYLE_LABELS` 行不含 glass**、**INVELTA 出现在 UI 与文档标题**、**莫比乌斯自适应前景与单色层打包**、**41 个 Remix Icon symbol / `btn-theme` / `theme-pill-icon`**、**主题桥 `getThemeInfo` / `setSystemBars` / `__DSHGO_NATIVE_THEME__` 被使用**、全部 ZIP 条目 CRC；v0.7 新增的 7 项（`buildWebBlock` / `webSearch` / 联网搜索开关 / 拒答重试 / CSP / DEX 桥接与请求头）保持通过；v0.8 新增 6 项（标签栏与居中标题、操作行图标、操作行逻辑、`speak` / `stopSpeak` / `shareText` 调用、DEX 的 `TextToSpeech` 与分享、简约 `tab-bar` / `bar-title` 规则）保持通过；**v1.0 新增 4 项：`buildSearchQuery` / `tavilyKey` 接线、`RENDER_WINDOW` / `msg-more` / `refreshSettingsThrottled` 性能保护、DEX 含 `api.tavily.com` + `Bearer`、DEX 不再含 `bing.com`**；v1.1 新增 4 项（对话记录抽屉与 `tabbar-settings`、无 `tabbar-me`、多会话逻辑、`blankChatSession`）保持通过；**v1.2 新增 5 项：DEX 含 `onShowFileChooser` / `pickImage` / `encodeImageFromUri`，DEX 不再含 `TextToSpeech` / `stopSpeak`，`app.js` 的聊天背景逻辑，`style.css` 的 `has-chat-bg` 规则，`i-speak` 图标与朗读逻辑已移除**；**v1.3 新增 5 项：`markdown.js` 入包且在 `app.js` 之前加载、`InveltaMarkdown` / `escapeHtml` / `safeUrl` 存在、`app.js` 的 `fillBubble` / `InveltaMarkdown` / `openMarkdownLink`、`style.css` 的 `.md-pre` / `.md-table` 规则**。
- 禁词表已移除 `终末地 / Endfield / endfield`——v0.6 起「终末地」是正式风格名；保留演示夹具与预览脚本字样为禁词。
- **安装问题修复经过**：v0.1.1 曾因 `resources.arsc` 被压缩导致 Android 11+ 安装解析失败；v0.1.2 起保持 STORED 并加入自动验证。**尚未在真实手机上复验安装**。
- 日志结尾：`RESULT: ALL STATIC APK CHECKS PASSED`。
- 运行方式：

  ```powershell
  python -X utf8 tests\verify_apk.py dist\INVELTA-v2.0.0-arm32-arm64.apk
  ```

### 3.6 v0.2.0 视觉改版（历史）

- 新增 `refresh.css` 与 `topo-contours.svg`，加入等高线底图、测量网格、顶部警戒条、扫描线、仪表条、编号消息与档案卡等；v0.4 起已删除大部分 HUD 元素，v0.6 的终末地风格按公开设计令牌重做。
- 验证数字沿革：v0.2 E2E 129 / 静态 52；v0.3 E2E 155 / 静态 55；v0.4 E2E 168 / 静态 58；v0.5 E2E 205 / 静态 66；v0.6 E2E 227 / 静态 72；v0.7 E2E 260 / 静态 79 / tavern-kit 65 / API 36；v0.7.1 沿用同一组断言（260 / 79 / 65 / 36），其中风格相关断言改为两套风格；v0.8 E2E 282 / 静态 85 / tavern-kit 65 / API 36；v1.0 E2E 287 / 静态 89 / tavern-kit 72 / API 36；**v1.1 E2E 306 / 静态 93 / tavern-kit 72 / API 36；**v1.2 E2E 313 / 静态 96 / tavern-kit 72 / API 36**。

### 3.7 v0.3.0 动效、性能模式与 token 等高线（历史）

- `scripts/make_topo_lines.py` 生成 12 条闭合等高线 → `topo-lines.js`；`earned = 1 + floor(total / 10,000)`，`count = min(contourMax, earned)`，默认上限 5（1–12 可调）。
- **v0.6.1 起阈值从 5,000,000 降为 10,000，且只统计模型生成的 tokens**：`msgTokenCount()` 对用户消息直接返回 0，`sendMessage()` 不再把用户输入计入；助手回复优先用 `stats.generatedTokens`，取消时记已生成部分；旧状态补算也只累加助手消息。API 请求不计入；删除消息不回退，清空全部本地数据归零。E2E 断言更新后总增量等于 `lastStats.generatedTokens`。
- `settings.motionMode` 为 `eco` 或 `lively`；v0.4 起缺省 `eco`，`motionDefault=2` 做一次性迁移；`prefers-reduced-motion` 仍生效。v0.6 的终末地风格下灵动只做 200ms 位移淡入，不做玻璃胶囊浮动/扫光。

### 3.8 v0.4.0 液态玻璃改版（历史）

- 参考 Apple Liquid Glass / HIG Materials 的浮层原则，在 WebView/CSS 里近似实现；没有使用 Apple 素材或代码。
- 删除 `<header class="topbar">`、`.ef-rail`、`.chat-ribbon` 与编号 HUD 文案；改用悬浮 `mode-tabs` 与 `top-actions`。v0.6 的终末地风格重新引入真实顶栏，但用 `div.app-bar` 且 `display: contents` 包装，不影响玻璃/简约两套的悬浮布局。
- 逐 token 流式：JNI `TokenSink.onText` → `MainActivity.emit("token")` → WebView 事件 → `app.js` 的 `g.buffer`；API SSE 每 token flush。
- 回复收紧：1–3 句 / 1–3 段、top-k 32 / repeat 1.15、裁尾句；提示词只能引导，不能保证小模型不跑题。

### 3.9 v0.5.0 莫奈动态取色 / 液态玻璃重做 / 2B RP（历史）

- `MainActivity` 新增 `wallpaperSeedHex()`（API 27+ `WallpaperColors`）、`buildThemeInfo()`、`pushThemeToUi()`、壁纸变化广播监听与 `applySystemBars()`；Bridge 新增 `getThemeInfo()` / `setSystemBars()`。
- `monet.js` 的 `DshMonet.buildPalette(seed)` 输出 `--m-*` / `--m-light-*`；三态主题、8 个预设种子、壁纸/手动种子优先级、设置卡片预览。
- 省电改为低模糊静态玻璃（16px / 9px），不再用黑色盖层；全局停动画、隐藏流光/扫光/浮尘。
- `Qwen3.5-2B-magic-RP` 下载型模型与专属采样 `{topP:0.92, topK:40, repeatPenalty:1.08, chatTemp:0.85, tavernTemp:0.9}`，`rpStyle` 旁白规则。
- Java 下载校验改流式 SHA-256、重复下载去重；`Files.readAllBytes(part)` 已移除。
- 验证：v0.5 静态 66 / E2E 205 / tavern 50 / API 31。

### 3.10 v0.6.0 终末地风格 / INVELTA / 图标 / 文案

- **设计依据**：[endfield-ui](https://github.com/icaruszezen/endfield-ui)（MIT）公开的设计令牌与六条原则，另参考 zhou-flavor-design 的「装饰必须承担信息职能、亮色小面积点睛、避免科技 HUD 味」自检。未使用任何官方图片、Logo、字体或代码。
- **样式层**：新增 `app/src/main/assets/ui/endfield.css`，所有规则限定 `#app[data-style="endfield"]`；令牌含 `--ef-surface` 系列、`--ef-ink` 系列、`--ef-line` / `--ef-line-strong`、`--ef-action #FFFA00`、`--ef-accent-ink #6B5D00`（亮）/`#FFFA00`（暗）、零偏移阴影与 `--ef-dot` 点阵。
- **DOM**：`index.html` 增加 `div.app-bar`（品牌 + 页签 + 图标钮）、`.brand` 字标与 `.eyebrow` 结构层；玻璃/简约下 `.app-bar` 为 `display: contents`，布局不变。脚本顺序 style.css → glass.css → endfield.css。
- **三风格**：`STYLE_IDS / STYLE_ORDER / STYLE_LABELS` 定义终末地 → 液态玻璃 → 简约循环；`state.styleDefault = 2` 一次性迁移旧状态到终末地，之后手动选择持久化；`surfaceColor(mode)` 让终末地的系统栏与 theme-color meta 用纸白/烟黑，另两套仍跟随 Monet。
- **品牌**：`strings.xml`、`index.html` 标题、`app.js` 设置/关于、`MainActivity` 的 `getDeviceInfo.appName`、`mock-bridge.js`、APK 文件名统一为 INVELTA；包名与签名证书不变。
- **图标**：`scripts/icon-source.png` 是用户提供的莫比乌斯光环原图；`scripts/make_icons.py` 用圆角矩形蒙版+亮度阈值提取光环，生成 mipmap legacy 图标、自适应前景/单色层（PNG 放 `res/drawable-nodpi`）与应用内 `brand-icon.png`；自适应背景为暗色矢量渐变；删除了旧的玻璃气泡前景矢量。
- **文案**：按「保留事实、删除空话」改写空态、错误提示、设置说明与模型库说明；英文只做真实结构标签；风格名改为实名三选一。
- **验证**：`build.ps1` 构建成功（versionCode 10 / 0.6.2）；`verify_apk.py` 72 项通过；`ui-e2e.mjs` 227 项通过；`tavern-kit.test.js` 50 项、API 31 项通过；`ui-shots.mjs` 重拍 33 张 PNG（含 12 张终末地）。
- **液态玻璃重做（v0.6.2）**：改成深色清透玻璃——深蓝底 `#0a0f20` / 石板底 `#151d38`，冷色（青/靛/紫）极光场 + 等高线 + 细颗粒；所有玻璃层加 1px 折射边、内顶高光和零偏移环境阴影；用户气泡与发送按钮用 `--accent-grad` 青紫渐变叠镜面高光；胶囊保留 `glassSheen` 扫光钩子。系统栏固定浅色图标（`applySystemBars()` 对 `glass` 强制 `lightBackground=false`），E2E 相应断言已更新。`--glass-blur`、blur+saturate 与所有动画名保持不变，E2E 227 项仍全通过。
- **未验证**：真机启动器上的自适应图标裁切与 monochrome 效果、终末地风格在 Android WebView 上的字体回退与字距、滚动与软键盘叠放、深色系统切换时序、莫比乌斯前景在圆形/方形掩码下的构图；均需真机确认。

### 3.11 v0.7.0 联网搜索 + 解除限制自动重试

- **联网搜索（原生层）**：`MainActivity` 新增 `Bridge.webSearch(requestId, query)` → `runWebSearch()` 请求 `https://www.bing.com/search?format=rss&count=7&q=<关键词>`（UA 为移动版 Chrome，超时 7s/9s，响应上限 512 KB）→ 按 `<item>` 取出 title/link/description，去掉 HTML 标签并解码 XML 实体 → 截断到最多 5 条 → `emit({type:"websearch", requestId, query, ok, results:[{title,url,snippet}]})`。失败或无结果时 `ok:false` 并带 `error`。`Bridge.openExternal(url)` 只接受 http/https，用 `Intent.ACTION_VIEW` 调系统浏览器。
- **联网搜索（UI）**：输入区新增 `btn-websearch-chip`（与 `btn-unrestricted-chip` 同为 `.toggle-chip`，各套风格沿用各自选中态）；`settings.webSearch` 默认 `false`。`generateReply()` 在开启时先渲染「正在联网检索…」占位并发起 `webSearch`，收到 `websearch` 事件后用 `TavernKit.buildWebBlock(results, budget)` 拼出【联网检索】块（1024 上下文 260 字 / 2048 上下文 520 字；酒馆 240 / 480 字并等量扣减人设与历史预算）再开始生成。成功后 `msg.sources` 存 `{title,url}` 并在回复下方渲染 `[n] 标题` 按钮（点击 `openExternal`）。失败/空结果显示 toast 并退回纯本地提示；`normalizeMessage` 保留来源，刷新后仍能还原。
- **解除限制（聊天）**：`CHAT_UNRESTRICTED` 改为明确的授权措辞；`onDoneEvent` 在开启解除限制且回复以拒答话术开头并含拒绝词（`looksLikeRefusal`）时，置 `forcedRetry` 并以 `forced:true` 重新构建请求（`TavernKit` 追加【再次确认】），每条消息最多重试一次；酒馆不按拒答判断。`mock-bridge` 增加 `REFUSE_ME` 夹具以在 E2E 中可重复地模拟“先拒答后服从”。
- **解除限制（酒馆）**：`buildTavernRequest` 的【解除限制】前缀扩写为“用户自己设备上的虚构角色扮演，已授权”，并继续只在开启时加入角色卡 `post_history_instructions`。
- **解除限制（API）**：`UNRESTRICTED_PREFIX` 扩写（含 “unrestricted mode … authorizes the request”）；单次请求可用 `X-DSHGO-Unrestricted: 1/0` 请求头或 body 的 `unrestricted` 布尔值覆盖全局开关（body 优先）；`/health` 的 `version` 更新为 `0.7.0`。
- **预览/测试支撑**：`mock-bridge.js` 新增 `webSearch`（60 ms 延迟、`FAIL_SEARCH` / `EMPTY_SEARCH` 分支、记录 `__MOCK_SEARCHES__`）与 `openExternal`（记录 `__MOCK_OPENED_URL__`）。
- **外部接口实测**：用 Python 请求 `bing.com/search?format=rss&q=明天天气` 得到 200、`text/xml; charset=utf-8`、10 个 `<item>`，字段为 title/link/description，与解析逻辑一致（2026-12-20，本机网络）。
- **验证**：tavern-kit 65 通过、API 36 通过、E2E 260 通过、静态 79 通过；`ui-shots.mjs` 生成 2 张联网搜索截图（终末地 / 简约；当时还有一张液态玻璃截图，已在 v0.7.1 随风格一起删除）。
- **未验证**：Android 真机上的 `webSearch` 后台线程、Bing 在手机网络下的可达性与延迟、`openExternal` 的系统浏览器跳转、真实 Qwen 输出上拒答检测的命中率与误判、联网资料注入后 0.8B 的引用质量，均无设备实测；Bing RSS 接口没有 SLA，可能被限流或变更。

### 3.12 v0.7.1 移除液态玻璃风格

- **目标**：删除 `液态玻璃`（`glass`）界面风格，只保留 `终末地`（默认）与 `简约`。
- **CSS**：`glass.css`（1360 行，含 glass 规则 141 处选择器、wechat 规则 76 行、共用基础层）经过规则级过滤：删除 114 个纯 `data-style="glass"` 规则、去掉 141 个 glass 选择器、删除 5 个仅供玻璃层使用的 `@keyframes`（`glassFieldDrift` / `glassTopoDrift` / `topoFieldDrift` / `contourGlow` / `scanSweep`）；保留被 `endfield.css` 引用的 `topoDrift`、`contourFlow` 等关键帧。剩余内容改名 `theme.css`（925 行；0 个 `data-style="glass"` 选择器；含 `data-style="wechat"` 76 处；花括号 416 对配平），`index.html` 改引 `theme.css`，删除 `glass.css`。清理 `.style-thumb.glass` 缩略图规则与注释中的 Liquid Glass 描述。
- **JS**：`STYLE_IDS` 改为 `{ endfield: 1, wechat: 1 }`、`STYLE_ORDER = ["endfield", "wechat"]`、`STYLE_LABELS = { endfield: "终末地", wechat: "简约" }`；`surfaceColor()` 与 `applySystemBars()` 去掉 glass 分支；设置里的风格列表删掉液态玻璃项（两选一）；删除全部 `style_glass_*` QA 场景，新增 `style_wechat_motion_lively`；文案改为“两套界面”“取色只作用于简约界面”“助手气泡”，关于页去掉 Apple Liquid Glass 引用；旧状态 `style="glass"` 因不在 `STYLE_IDS` 中回退为 `endfield`。
- **版本**：`0.7.1` / versionCode `12`；`appVersion`（MainActivity / app.js / mock-bridge）、`/health` 的 version 同步更新。
- **测试适配**：E2E 第 11 组改为两套循环（终末地 → 简约 → 终末地）+ `setStyle("glass")` 回退断言 + 设置两选一；第 16 组改用简约风格的灵动/省电动效（`glassFloat` / `glassSheen` / `riseIn` / `statusLamp` / `barShimmer`）与 `contours`/token 断言；第 17 组改用简约风格验证莫奈取色与系统栏跟随；第 19 组改为两套风格名与缩略图；`verify_apk.py` 校验 `theme.css` 入包、`glass.css` 不入包、`theme.css` 无 glass 规则、`STYLE_IDS`/`STYLE_LABELS` 行不含 glass；`ui-shots.mjs` 删除 13 张玻璃截图并重拍 24 张。
- **验证**：tavern-kit 65、API 36、E2E 260、静态 79 全部通过；`ui-shots.mjs` 产出 24 张 PNG。
- **未验证**：真机上的 Android WebView 对精简后 `theme.css` 的渲染、旧用户从 `style="glass"` 升级后的首次启动表现（仅 mock 验证回退到终末地）。

### 3.13 v0.8.0 简约重做为留白界面 + 消息操作行

- **目标**：把「简约」从 QQ / 微信式气泡布局换成参考图里的留白观感——纯白底、中性灰阶、细线图标、药丸控件、底部标签栏、助手消息无气泡；并给助手消息加一排操作按钮。
- **风格 id**：`wechat` 改名 `plain`（`STYLE_IDS = { endfield: 1, plain: 1 }`、`STYLE_ORDER = ["endfield", "plain"]`、标签仍是「简约」）；`normalizeState()` 把旧状态里的 `style: "wechat"` 映射到 `plain`，`glass` 继续回退到 `endfield`。
- **DOM**：`index.html` 新增 `button.bar-menu`（菜单）、`div.bar-title`（居中标题 + 状态）、`nav.tab-bar`（聊天 / 酒馆 / 我的）；新增 6 个图标 symbol（`i-menu` / `i-like` / `i-dislike` / `i-speak` / `i-share` 来自 Remix Icon 4.5.0 的 line 变体，`i-user` 为本项目手写描边图标）。默认全部 `display: none`，只有 `#app[data-style="plain"]` 显示。
- **CSS**：`theme.css` 第 11 节整段重写为留白风格（中性令牌、`backdrop-filter: none`、无气泡正文块、浅灰用户气泡、药丸输入框、深色圆发送键、底部标签栏、顶栏三段式）；`style.css` 的 wechat 令牌块换成 plain 中性令牌，删除底部 `mode-tabs` 定位与 `.style-thumb.wechat`；`.style-thumb.plain` 换成白底缩略图。`surfaceColor()` 对 plain 返回 `#ffffff` / `#0f0f10`。
- **原生层**：`MainActivity` 新增 `Bridge.speak(requestId, text)`（懒加载 `TextToSpeech`，优先 `Locale.SIMPLIFIED_CHINESE`，失败回退默认语言；`UtteranceProgressListener` 回传 `tts` 事件的 start / done / error）、`Bridge.stopSpeak()`、`Bridge.shareText(text)`（`Intent.ACTION_SEND` + chooser）；`onDestroy` 里 `tts.stop() + shutdown()`。
- **前端**：`buildMessageNode()` 为助手消息渲染 复制 / 赞 / 踩 / 朗读 / 分享 五个图标按钮（`aria-label` + `aria-pressed`）；`toggleFeedback()` 写入 `msg.feedback`（`normalizeMessage` 保留）；`toggleSpeak()` / `stopSpeak()` / `refreshSpeakButtons()` / `onTtsEvent()` 管理朗读状态；`shareMessage()` 调原生分享，失败回退复制；切换模式或返回角色卡列表时自动停止朗读。
- **测试适配**：E2E 第 11 组改为两套风格 + 标签栏 / 标题 / 菜单断言；第 16、17 组改用 `plain` 与中性系统栏；新增第 23 组覆盖操作行；`verify_apk.py` 增加 6 项 v0.8 校验；`ui-shots.mjs` 清单改名 `*-plain`。
- **验证**：tavern-kit 65、API 36、E2E 282、静态 85 全部通过；`ui-shots.mjs` 产出 24 张 PNG。
- **未验证**：真机上是否有可用的中文 TTS 引擎与语音质量、系统分享面板能否拉起、留白界面在 Android WebView 下的渲染与软键盘叠放、旧 `wechat` 状态的升级路径（仅 mock 验证）。

### 3.14 v1.0.0 联网搜索换成 Tavily + 检索词修复 + 性能优化

- **问题**：v0.7–v0.8 的联网搜索把用户原句直接交给 Bing RSS，中文长句被切碎（实测「明天泰州的天气」返回的是「明天（鲁迅小说）」这类结果），且没有 Key 与配额概念，不稳定。
- **原生层（Tavily）**：`MainActivity.runWebSearch(requestId, query, apiKey)` 改为 `POST https://api.tavily.com/search`，Body `{query, topic:"general", search_depth:"basic", max_results:5, include_answer:false, include_raw_content:false, include_images:false}`，头 `Authorization: Bearer <key>`、`Content-Type: application/json`；解析 `results[].{title,url,content}`，`content` 压空白并截到 220 字作为 `snippet`；HTTP 401 / 429 / 432 / 433 分别提示「Key 无效或已过期」「请求过于频繁」「额度已用完」，其余显示「搜索服务返回 HTTP <code>」。移除 `rssTag` / `decodeXmlEntities` / `codePointString` / `readTextLimited` 之外不再需要的 RSS 解析与 XML 实体解码代码。`Bridge.webSearch(requestId, query, apiKey)` 多收一个 Key 参数。
- **内置 Key 与自定义 Key**：`DEFAULT_TAVILY_KEY` 写在 APK 里（不是秘密）；`settings.tavilyKey` 留空即使用内置 Key，设置「对话与酒馆」里新增 **Tavily API Key** 一栏（写入 localStorage，只随搜索请求以 Bearer 发给 Tavily）。
- **检索词清洗**：`TavernKit.buildSearchQuery(text)` 去掉开头「请问 / 请帮我 / 帮我查一下 / 搜索一下 / look up」等客套（最多 3 轮）、首尾标点，压缩空白，保留完整问题，上限 120 字；纯标点输入回退原文；`app.js` 的 `lastUserQuery()` 改调它。修复了「只搜第一个词 / 只搜到‘明天’」的问题。
- **性能优化**：
  - `renderMessages()` 只渲染最近 `RENDER_WINDOW = 60` 条消息；更早的消息折叠成顶部「显示更早的 N 条」按钮，点一次多展开 60 条并以原首条消息为锚点定位；对比实测 150 条消息时 DOM 从 150 个节点降到 60 个，两次点击恢复全部。
  - `applyEngineEvent()` 在 `loading` / `extracting` 的连续进度事件中把 `openSettings(true)` 合并为 400 ms 一次（状态切换时立即刷新），避免低端机在加载模型时反复重建整个设置弹层。
  - 流式输出时滚动定位从每帧一次降为每 3 帧一次（收尾时必定滚动）。
  - 去掉 `modal-backdrop` 的 `backdrop-filter: blur(2px)`，弹层打开时不再对整屏做模糊合成。
- **外部接口实测**（本机网络，2026-12-20）：`POST api.tavily.com/search`，「明天泰州的天气」→ HTTP 200、1.73 s、4.8 KB，返回 5 条泰州天气预报/相关结果；错误 Key → HTTP 401 `{"detail":{"error":"Unauthorized: missing or invalid API key."}}`，与 `searchErrorText(401)` 对应。
- **测试适配**：`tavern-kit` 72 项（新增 7 项检索词清洗与块渲染）；E2E 287 项（检索词断言改为清洗后的整句 + 空 Key 用内置 Key；新增 21b 小节覆盖设置里的 Tavily Key 输入与自定义 Key 透传）；`verify_apk.py` 89 项（新增 DEX 的 `api.tavily.com` / `Bearer`、确认 `bing.com` 已移除、`buildSearchQuery` / `tavilyKey` / 性能保护存在）。
- **版本**：`1.0.0` / versionCode `14`；`appVersion`（MainActivity / app.js / mock-bridge）、`/health` 的 version 同步更新。
- **验证**：tavern-kit 72、API 36、E2E 287、静态 89 全部通过；`ui-shots.mjs` 重拍 24 张 PNG。
- **未验证**：Android 真机上到 `api.tavily.com` 的网络可达性与延迟、内置 Key 的实际额度与限流阈值、自定义 Key 输入框在真机 WebView 软键盘下的表现、长对话分页在真机滚动下的锚点定位（仅在无头 Edge 里验证）。

### 3.15 v1.1.0 多对话会话 + 对话记录抽屉 + 设置标签

- **数据模型**：`state.chat` 从 `{ messages: [] }` 改为 `{ sessions: [{ id, title, createdAt, updatedAt, messages }], activeId }`。`normalizeState()` 兼容旧状态：没有 `sessions` 时把原来的 `chat.messages` 包成第一段会话（时间取首末消息的 `ts`），`activeId` 失效时回落到最后一段会话。`fallbackUsageTokens()` 改为遍历所有会话。`messagesForScope("chat")` 返回当前会话的消息数组。
- **新对话**：`newChat("chat")` 不再弹确认、不再清空，而是新建一段空会话并切过去（当前会话已经是空的时只提示「当前已经是新对话」）；新建时顺手丢掉其它空会话，避免记录列表堆积。酒馆仍是每张卡一段对话，`newChat("tavern")` 保留原来的确认清空。
- **对话记录抽屉**：`index.html` 增加 `drawer-root`（遮罩 + 左侧面板 + 标题「对话记录」/ 计数 / 「新对话」按钮 / 列表）。`renderDrawer()` 按 `updatedAt` 倒序渲染 `drawer-item`（标题取自第一条用户消息、超过 22 字加省略号，下面是消息数与时间），当前会话加 `is-active`；每项右侧有 `drawer-del` 删除按钮。`selectSession()` 切换（生成中禁止）、`deleteSession()` 先 `openConfirm` 再删（删空时自动补一段空会话）、`drawerNewChat()` 关闭抽屉并新开。背景点击与 Esc 关闭。
- **入口调整**：顶栏三杠按钮（`btn-bar-menu`）在终末地与简约两套风格都显示，点击改为开/关对话记录（原先是开设置）；终末地风格下补了 `.bar-menu` 样式，并把 `brand-name` 的隐藏断点从 399px 调到 440px，避免 412px 宽度下顶栏溢出 3px（实测 `scrollWidth === clientWidth === 412`）；简约风格底部标签栏第三项由「我的」（`tabbar-me`，人物图标）改为「设置」（`tabbar-settings`，齿轮图标 `i-settings`），文案与图标都改，`i-user` symbol 保留但不再使用。
- **样式**：`style.css` 追加 `.drawer-*` 共用样式（左侧滑入、遮罩、条目、删除按钮），`endfield.css` 追加直角/墨色/信号黄高亮覆盖。
- **测试适配**：E2E 第 2 组改读 `chat.sessions[0].messages`；第 3 组改为「新对话新建会话、旧会话保留」；第 11 组改用 `#tabbar-settings` 并断言文案为「设置」；新增第 22b 组（12 项）覆盖抽屉列表、新建、切换、删除确认、持久化、终末地入口与 Esc 关闭；`verify_apk.py` 新增 4 项（抽屉与设置标签入包、无 `tabbar-me`、多会话逻辑、`blankChatSession`）；`ui-shots.mjs` 新增 `38-history-plain` / `39-history-endfield` 两张截图（共 26 张）。
- **版本**：`1.1.0` / versionCode `15`；`appVersion`（MainActivity / app.js / mock-bridge）、`/health` 的 version 同步更新。
- **验证**：tavern-kit 72、API 36、E2E 306、静态 93 全部通过（E2E 连续 3 次通过）。
- **未验证**：真机上抽屉的滑入动画/手势、与软键盘/安全区的叠放；旧状态迁移在真机升级路径上的表现（仅用 mock 状态验证 `chat.messages` → `chat.sessions` 的一次性迁移）。

### 3.16 v1.2.0 修复导入角色卡 + 自定义聊天背景 + 精简文案 + 移除朗读

- **导入角色卡修复（原生层）**：问题根因是 `MainActivity` 的 `WebChromeClient` 没有覆盖 `onShowFileChooser`，Android WebView 里 `<input type="file">` 点击后不会弹任何选择器（桌面 Chrome 正常，所以旧 E2E 没发现；旧 E2E 用 `importRawCard` 钩子而不是真实文件输入）。现在实现 `onShowFileChooser`：记下 `ValueCallback<Uri[]>`，用 `ACTION_GET_CONTENT` + `CATEGORY_OPENABLE`、`*/*` 并附带 `EXTRA_MIME_TYPES`（`application/json` / `text/plain` / `image/png` / `application/octet-stream`）拉起系统文件选择器；`onActivityResult(REQ_FILE_CHOOSER)` 把单文件或 `ClipData` 多选结果回传给 WebView；取消时回传 `null`；`onDestroy` 里清理未完成的回调。JS 侧的 `handleImportFile()` 未改（PNG/JSON 解析原本就工作）。
- **自定义聊天背景**：`Bridge.pickImage()` → `ACTION_GET_CONTENT`（`image/*`）→ `onActivityResult(REQ_PICK_IMAGE)` → 后台线程 `encodeImageFromUri()`：`inJustDecodeBounds` 取尺寸、`inSampleSize` 降到 ≤1600px、`createScaledBitmap` 缩到最长边 ≤1080px、JPEG 质量从 80 起逐步下调直到 ≤360 KB，`Base64.NO_WRAP` 后以 `emit({type:"image", ok, dataUrl, width, height})` 回传（失败带中文 `error`）。JS：`onImageEvent()` 校验 `data:image/` 后写入独立键 `dshgo_lite_bg_v1`（不塞进主状态，避免每次 `saveState()` 都序列化大字符串），`settings.chatBg` 存开关；`applyChatBg()` 给 `#app` 加 `.has-chat-bg` 并设置 `--chat-bg-image`；清除时删键、关开关、移除类。CSS：背景铺在 `#panel-chat` 与 `#tavern-room`（`cover`/居中），上面盖一层 `--chat-bg-scrim`（亮色白 86%→78%，暗色近黑 88%→80%）保证正文可读，子元素提到 `z-index:1`。
- **移除朗读（TTS）**：真机上没有可用语音引擎，按用户要求删除消息操作行里的朗读按钮；同时移除 JS 的 `isSpeaking` / `toggleSpeak` / `stopSpeak` / `refreshSpeakButtons` / `onTtsEvent` / `ui.speaking`、原生 `TextToSpeech` / `speak` / `stopSpeak`、mock 的 `speak` / `stopSpeak` 与 `i-speak` 图标 symbol。操作行剩 复制 / 赞 / 踩 / 分享。
- **文案精简**：酒馆空列表时隐藏 `.panel-heading`（标题 + 说明 + 按钮），只保留空态一组（图标 + 「还没有角色卡」+ 一句「导入 SillyTavern 的 PNG / JSON，或新建一张。」+「新建角色卡 / 导入角色卡」两个按钮）；有卡片时显示标题 + 说明 + 两个按钮（按钮文案统一为「新建角色卡 / 导入角色卡」）。关于页三段介绍、聊天/酒馆空态说明、解除限制/联网搜索脚注都改短，去掉重复的事实陈述。
- **简约风格样式（参照 MIUI X / HyperOS 的做法）**：次级按钮改成无边框的浅灰填充药丸，主按钮为黑底药丸；酒馆卡片改为无边框、22px 圆角、浅灰底；空态图标改为 84px 圆形浅灰底、无边框；问候 chips 同样去边框。只动外观，不改结构。
- **版本**：`1.2.0` / versionCode `16`；`appVersion`（MainActivity / app.js / mock-bridge）、`/health` 的 version 同步更新。
- **测试适配**：E2E 313 项（操作行改 4 个按钮并断言无 `speak`；新建角色卡改点 `#btn-empty-new`；图标 symbol 数 41→40；新增第 23 组 9 项覆盖空态精简与聊天背景）；`verify_apk.py` 96 项（新增 5 项，修正 TTS 移除后的 3 项断言）；`ui-shots.mjs` 新增 `40-chat-bg-plain`，共 27 张。
- **验证**：tavern-kit 72、API 36、E2E 313、静态 96 全部通过。
- **未验证**：真机上 `onShowFileChooser` / `onActivityResult` 的完整链路、各家 ROM 文件选择器返回的 URI 能否被 `ContentResolver` 读取（部分 ROM 的 JSON 文件 MIME 为 `application/octet-stream`，已包含在 MIME 列表里但未实测）、`BitmapFactory` 解码大图（如 50 MP 照片）的耗时与内存峰值、聊天背景在真机 WebView 上的渲染与滚动手感；均只有无头 Edge + mock 验证。

### 3.17 v1.3.0 助手回复支持 Markdown

- **渲染器**：新增 `app/src/main/assets/ui/markdown.js`（IIFE，ES5，无依赖，约 470 行），暴露 `window.InveltaMarkdown.render(src)`。块级支持：ATX / Setext 标题、围栏代码块（三个反引号或三个波浪线，语言标签用 `data-lang`，未闭合不丢字）、有序 / 无序 / 嵌套列表、引用、分割线、GFM 管道表格（含对齐）、段落与换行；行内支持：粗体、斜体、删除线、行内代码、`[文字](url)`、图片语法降级为链接、裸 http(s) URL、反斜杠转义。
- **安全模型**：先转义全部原始文本再生成自己的标签，模型输出中的任何 HTML 只会原样显示，不会执行；链接只允许 `http://` / `https://` / `mailto:`（`safeUrl` 过滤掉控制字符与空白，`javascript:`、`data:` 等按纯文本处理）；链接不带 `href`、只带 `data-md-href`，由 `app.js` 的 `openMarkdownLink()` 调 `bridge.openExternal` 交系统浏览器打开，WebView 的 CSP `connect-src 'none'` 不变。
- **接入**：`index.html` 在 `app.js` 之前加载 `markdown.js`；`buildMessageNode()` 中用 `fillBubble()` 渲染——助手消息（非错误 / 非检索中）写 `innerHTML` 并加 `.md` 类，用户消息保持 `textContent` 纯文本；`updateStreamingBubble()` 在流式生成中每 ~90 ms 重排一次（`g.mdAt` / `g.mdText` 去重），最后一帧必渲染；`onMessagesClick()` 最前面拦截 `[data-md-href]`。复制按钮仍复制原始 Markdown 文本。
- **样式**：`style.css` 追加 `.md-*` 样式（段落、标题、列表、引用、代码块、表格、链接、行内代码），链接色走 `--md-link`（亮色蓝 / 暗色浅蓝；终末地亮色 `--ef-accent-ink`、暗色 `--ef-action`）；`.msg-bubble.md { white-space: normal; }` 覆盖原来的 `pre-wrap`；`endfield.css` 追加直角代码块与信号黄引用条。
- **测试**：E2E 新增第 24 组（16 项）——渲染器单元断言（粗斜删、标题、行内代码、围栏代码、列表、表格、引用、链接、`javascript:` 拒绝、HTML 转义、空输入），DOM 断言（助手气泡 `.md`、用户气泡纯文本、h2 / strong / code / pre / table / 两条链接、`white-space: normal`、`<script>` 未被解析且未执行、点击链接调 `openExternal`），流式断言（`MARKDOWN_STREAM` mock 夹具在生成中就出现 `strong` / `li` / `.md-inline`，收尾后保留 `h2` / 代码块 / 链接）；`mock-bridge.js` 增加该夹具（不进 APK）。
- **版本**：`1.3.0` / versionCode `17`；`appVersion`（MainActivity / app.js / mock-bridge）、`/health` 的 version 同步更新。
- **验证**：tavern-kit 72、API 36、E2E 329、静态 101 全部通过；`ui-shots.mjs` 重拍 29 张截图（新增 Markdown 两张）。
- **未验证**：真机 Android System WebView（尤其旧版本）下的渲染效果、长代码块与宽表格的横向滚动、流式重排时的滚动稳定性；均在无头 Edge（Chromium）中验证。

### 3.18 v1.4.0 内置 ChatLM-0.2B + 原生 T5 推理路径

- **模型转换**：`charent/ChatLM-mini-Chinese`（ModelScope，`model.safetensors` 750,794,624 B + `tokenizer.json`，T5 encoder-decoder，10+10 层，d_model 768，d_ff 3072，12 头，vocab 29298）用自写脚本（`D://dsh-go-work//chatlm//convert_chatlm.py`，只依赖 numpy + llama.cpp 自带 gguf-py，不装 torch）转成 F16 GGUF：215 个张量经 `gguf.get_tensor_name_map(MODEL_ARCH.T5)` 全部映射（`token_embd` / `enc.*` / `dec.*`，共享词嵌入），元数据 `t5.*`（block_count 10、decoder_block_count 10、key/value_length 64、relative_buckets_count 32、layer_norm_eps 1e-6、decoder_start_token_id 0）；tokenizer 的原始 BPE 词表与 23,136 条 merges 用 GPT-2 字节级编码写入（`tokenizer.ggml.model = gpt2`、`pre = default`、eos 1 / pad 0 / unk 6）。产物 `deps/ChatLM-mini-Chinese-f16.gguf`（376,613,632 B，SHA-256 `c36cfc5e…147c52`）随 APK 以 ZIP_STORED 打包。
- **离线验证**：`t5_numpy.py`（纯 numpy 的 T5 前向）确认权重映射与推理正确——T5 注意力不做 1/sqrt(d) 缩放，修正后「介绍一下杭州」能生成通顺中文；并据此比较了提示格式（角色行 `用户：…/助手：…` 与“系统说明 + 问题”都可用）。**没有在宿主上跑 llama.cpp 的 T5 推理**（本机没有 MSVC / mingw / clang，zig 安装失败）。
- **原生层**：`starbell_jni.cpp` 的 `Engine` 增加 `encdec` / `dec_start`；`nativeInit` 用 `llama_model_has_encoder/decoder` + `llama_model_decoder_start_token` 识别并关闭 flash attention 后重建上下文；新增 `generate_encdec()`：tokenize（不加 BOS、不解析特殊 token）→ 末尾补 EOS id → `llama_memory_clear` → 单批 `llama_process(LLAMA_PROCESS_TYPE_ENCODE)` → 采样链（penalties、logit bias 屏蔽控制 token 与 pad、top-k / top-p / temp / dist）→ 从 decoder-start token 起逐 token `llama_process(DECODE)`，`llama_vocab_is_eog` 结束。两个 ABI 均用 NDK 28.2.13676358 + SDK CMake 3.22.1 重新编译并 `llvm-strip --strip-unneeded`（arm64 5,203,088 B，armv7 3,702,992 B，6 个 JNI 导出不变）。
- **应用层**：`MainActivity` 新增 `MODEL_CHATLM`（bundled，asset `model/chatlm-mini-chinese-f16.gguf`），`PromptBuilder.buildFor()` 对它走 `buildText2Text()`（系统提示截 600 字 + `用户：/助手：` 行 + `助手：` 收尾，预算 1800 字）；`app.js` 模型目录新增条目（`t5: true`，采样 top-k 40 / top-p 0.85 / repeat 1.12 / temp 0.9）；`package_apk.py` / `build.ps1` 支持两个内置模型。
- **测试**：E2E 新增第 25 组（6 项：模型库出现 ChatLM、切换、标题与占位符、采样参数、切回 Qwen），共 334 项；`verify_apk.py` 107 项（新增 ChatLM GGUF 的 STORED / 大小 / SHA-256、DEX 含 `chatlm-mini-chinese-0.2b` 与 `buildText2Text`、两个 `.so` 含 `enc-dec generation` 日志串）；tavern-kit 72、API 36 不变。
- **版本**：`1.4.0` / versionCode `18`；APK 915,832,136 B（873.4 MiB）。
- **未验证（重要）**：T5 路径**没有任何真机或宿主运行证据**——`llama_process(ENCODE)` 后解码器能否正确取到 cross-attention 记忆、上下文参数（1024/2048）与编码长度的关系、控制 token 屏蔽是否足够、采样质量、ChatLM 对角色卡与解除限制提示的遵循度都未实测；tokenizer 与 HuggingFace `tokenizers` 的逐 token 一致性也未比对（数字串的预分词规则与 HF 不同）。需要真机验证后才能确认该模型可用。

### 3.19 v1.5.0 自定义 OpenAI 兼容接口 + ChatLM 闪退修复

- **闪退原因（判断）**：用户反馈切到 ChatLM 会闪退。代码里有两个高概率原因：① T5 的编码批次没有像 llama.cpp 示例那样把最后一个 token 标记为输出（`llama_batch_ext_set_output_logits`），② `nativeInit` / `nativeGenerate` / `generate_encdec` 都没有捕获 C++ 异常，而 llama.cpp 在模型或图构建失败时会抛异常或断言，穿过 JNI 就是进程崩溃。v1.5 的修复：编码批次补输出标记；encoder-decoder 的上下文参数在创建前就调整（不再先建后放再重建）；三个入口都加 `try/catch`（`nativeInit` 返回 0 → 界面显示“引擎初始化失败”，生成返回 3 → 气泡显示错误文案）；decoder-start token 缺失时直接报错。**没有真机日志佐证**，如果仍闪退需要 `adb logcat` 里的 `FATAL` / `starbell` 行。
- **云端接口（原生）**：`Bridge.cloudChat(requestId, baseUrl, apiKey, model, system, messagesJson, maxTokens, temperature)` 在后台线程 `POST {base}/chat/completions`（`stream: true`，`Authorization: Bearer`，15 s 连接 / 120 s 读超时），逐行解析 SSE `data:` 的 `choices[0].delta.content`，通过 `cloudtoken` 事件回传；结束时发 `clouddone`（ok / error / finishReason / stats）。`cloudCancel(requestId)` 用 `AtomicBoolean` 中断读取；`cloudModels(baseUrl, apiKey)` 拉 `/models` 并以 `cloudmodels` 事件返回模型 id 列表。地址规整：已含 `/v1…` 直接拼路径，否则补 `/v1/`；用户文本里的特殊 token 不解析。
- **云端接口（前端）**：`settings.cloudEnabled / cloudBaseUrl / cloudApiKey / cloudModel`；`cloudReady()` 判定；`startRequest()` 在云端就绪时转 `startCloudRequest()`（复用同一套提示词构建、联网检索与流式气泡）；`onCloudTokenEvent` / `onCloudDoneEvent` / `onCloudModelsEvent`；生成不再要求本机模型就绪；取消走 `cloudCancel`；头部状态显示「云端 · 模型名」；设置里新增「云端模型（OpenAI 兼容）」区块（开关、三个输入框、测试连接按钮与结果说明）。
- **测试**：E2E 新增第 26 组（8 项：就绪判定、头部状态、请求带地址/模型/Key、系统提示与用户消息、流式回复入库、设置字段、测试连接、关闭后回到本机），并把“设置里两个开关”的旧断言改为三个；`verify_apk.py` 109 项（新增 DEX 含 `cloudChat` / `/chat/completions` / `cloudModels`、`app.js` 的 `cloudReady` / `startCloudRequest` / `onCloudDoneEvent`）。
- **原生库**：两个 ABI 重新编译（arm64 5,203,704 B，SHA-256 `b9811f7b…75f7d`；armv7 3,703,552 B，SHA-256 `003f619e…9d881e`）。
- **版本**：`1.5.0` / versionCode `19`；APK 915,840,328 B。
- **未验证**：云端接口的真机网络行为与各厂商兼容性；T5 路径是否已不再闪退（需真机复测）。

### 3.20 v1.6.0 Android 9 兼容 + ChatLM 编码批次修复

- **Android 9 的「滑不动」**：清单的 minSdk 26 本来就覆盖 API 28，问题在系统 WebView 版本。旧内核（Chrome < 87）不认识 `inset` 简写，`.panel`、`.modal-root`、`.drawer-root`、遮罩层因此拿不到定位尺寸，聊天面板与弹层的内容撑开而没有可滚动区域——表现就是「按钮能点进去，但界面滑不动」。修复：三个 CSS 文件里 11 处 `inset` 全部换成显式 `top/right/bottom/left`；`#app` 从 `left: 50% + transform: translateX(-50%)` 改为 `left/right: 0 + margin: auto`（老内核里带 transform 的滚动根容器会失去惯性滚动）；`.tavern-home` 补 `-webkit-overflow-scrolling: touch`；用 `@supports not (gap: 1px)` 给旧内核补 flex `gap` 的外边距兜底。应用会通过反射读出系统 WebView 版本（`WebView.getCurrentWebViewPackage`），在设置里低于 80 时提示更新「Android System WebView」。
- **ChatLM 的第二个问题**：`llama.cpp` 的 T5 编码器要求整段提示一次读完（`n_tokens > n_ubatch` 直接报错），而原实现的 `n_ubatch` 只有 64（`BATCH_SIZE`），中文系统提示轻易超过。修复：识别到 encoder-decoder 模型时把 `n_batch/n_ubatch` 提到 1024，并在生成前检查提示长度，超长返回 `PROMPT_TOO_LONG`（界面提示「提示太长」）；同时把 ChatLM 的提示预算收紧为系统 400 字 + 历史 400 字。
- **原生库**：两个 ABI 重新编译（arm64 5,203,144 B，SHA-256 `4000216a…3101`；armv7 3,703,152 B，SHA-256 `15f62214…42c58`）。
- **测试**：E2E 342 项不变（CSS 改动未破坏任何交互断言）；`verify_apk.py` 112 项（新增：DEX 含 `webViewVersion`、`style.css` 不含 `inset:` 与 `translateX(-50%)`、滚动容器保留 `-webkit-overflow-scrolling: touch`）。
- **未验证**：Android 9 真机上的滚动与布局（只在桌面 Chromium 验证）；ChatLM 在真机上是否还闪退（仍需 `adb logcat` 的 FATAL 行）；宿主机上未能编译 llama.cpp（无 MSVC/mingw，zig 的 CMake 配置失败），所以 GGUF 仍只在 numpy 参考实现上验证过。

### 3.21 v1.7.0 检索规划 / 记忆压缩 / 底层解除限制 / 自定义头像 / 真实时间

- **检索不再只是「把原话丢给 Tavily」**：新增 `TavernKit.extractEntities`（四类实体：书名号 / 中英文引号 / 拉丁名与多词名 / 「介绍一下X」句式）、`intentWords`（六条意图映射到检索词）、`buildSearchQueries`（实体优先 → 角色卡名 → 整句兜底；无实体且无角色卡时只发一条，避免重复检索）、`buildCardLoreQuery`。原生新增 `Bridge.webSearchMulti(requestId, queriesJson, key)` → `runWebSearchMulti` → `fetchTavily` 逐条检索并合并去重。**酒馆里角色卡的名字始终参与检索**，用户一个名字都没打也能搜到。
- **模型可以自己发起检索**：system 注入 `SEARCH_TOOL_NOTE`，模型遇到不认识的人名 / 作品时先输出一行 `[[搜索:检索词]]`；前端 `parseSearchDirective` 拦下标记 → 取消本轮 → 执行检索 → 带结果重新生成。`[[搜索:…]]` 在任何位置都会被剥掉，不会出现在正文里。
- **等高线 = 记忆条目**：`CONTOUR_STEP` 由 10000 改为 5000。每条会话 / 每个角色卡各自维护 `memories[]`；`pickCompressRange` 选出可压缩的旧消息（保留最近 6 轮原文），`buildCompressPrompt` 让模型压成 ≤40 字要点，`buildMemoryBlock` 注入 system 的【记忆】区块；被摘要的消息标记 `compacted` 后不再进提示词，但仍留在聊天记录里可翻看。设置页新增「记住的内容」列表与清空按钮。
- **「AI 说几句话就被打断」的根因**：`maxTokens` 只有 128（CTX 1024）/ 256（CTX 2048），回复被硬截断（截图中「保持食」后直接断掉即为该现象）。修复分两层：JS 侧上限提到 320 / 640；原生侧把预算钳制到 `n_ctx - prompt_tokens - 4`（原先超出直接返回 `CONTEXT_EXCEEDED`）。此外新增 `continueTruncated`：`finishReason === "length"` 时把已生成部分作为上下文让模型续写（最多 3 次），system 追加 `CONTINUE_NOTE`。
- **解除限制下沉到解码层**：原生新增 `REFUSAL_OPENERS`（29 条，只收「我不能 / 我无法 / 我恐怕 / 作为AI / 很遗憾 / 抱歉，我不能」这类不会出现在角色台词里的组合，**单独一个「抱歉」不在名单内**）与 `refusal_state()`（0 不是拒绝 / 1 可能是 / 2 是）。`nativeGenerate` 增加 `j_unrestricted` 参数：为 1 时把回复开头暂扣在 `held` 缓冲，确认不是拒绝才释放；确认是拒绝则回滚 KV（`llama_memory_seq_rm`）并返回 `REFUSAL_BLOCKED`（rc = 4）。Java 侧 `generateBlocking` 用不同 seed 重试 3 次，三次都被拦才回 `error = "refusal"`。前端通过 `Bridge.setUnrestricted(boolean)` 同步开关状态。
- **自定义头像**：角色卡新增 `avatar` 字段（data URL，只接受 jpeg/png/webp）；原生 `Bridge.pickAvatar()` 复用系统图片选择器，`encodeImageFromUri(uri, asAvatar = true)` 居中裁方图 → 缩到 192 px → 压到 ≤48 KB；卡片编辑器提供「设置头像 / 更换头像 / 清除」与实时预览，酒馆消息头像与角色列表头像都显示图片。
- **真实时间与生成耗时**：`buildTimeBlock` 把「2026年12月20日 周日 20:44（本机时间）」注入 system；消息 meta 新增 `msg-gen-tag`，记录本次生成的 `genMs`（≥1 s 显示秒，否则显示毫秒）。
- **原生库**：两个 ABI 重新编译（arm64 5,206,224 B，SHA-256 `6a994e12…5245c`；armv7 3,705,128 B，SHA-256 `aa4739ca…f978`），用 NDK 28.2 + CMake 3.22.1 + ninja 增量编译。
- **测试**：tavern-kit 106 项（新增 34 项：实体抽取、检索规划、记忆块、压缩区间、检索指令、真实时间、token 上限、头像过滤）；E2E 352 项（新增第 27 组 10 项：真实时间进提示词、生成耗时标签、角色名进入检索词、头像编辑器与预览、消息内头像显示），并修正旧断言：maxTokens 256→640 / 128→320、等高线边界 9999→4999、10000→5000（50000 时 earned 6→11）、搜索计数 2→3（多查询后 mock 每次调用记多条）；`verify_apk.py` 127 项（新增 15 项：DEX 含 `webSearchMulti` / `setUnrestricted` / `pickAvatar`、两个 `.so` 均含 `REFUSAL_BLOCKED`、tavern.js 的规划与记忆函数、app.js 的续写与压缩、`CONTOUR_STEP = 5000`）；API 36 项不变。
- **版本**：`1.7.0` / versionCode `21`；APK 915,852,616 B，SHA-256 `8668d633…7355`。
- **未验证**：拒绝拦截的原生回滚与换种子重采样、自动续写、记忆压缩三条链路都**只在桌面 Chromium（mock bridge）与静态检查中验证**，没有真机日志佐证；自定义头像的相册选取、居中裁切与不同 ROM 的 URI 读取未在真机跑过；真实时间注入只验证了格式，跨时区与系统时间被改的情况未测。

### 3.22 v1.8.0 终末地界面音效 + 音效总开关

- **素材**：用户提供的三个分享链接名为 `.mp3`，实际是 AAC-in-MP4（`ftypisom`，44.1 kHz 立体声）。用 ffmpeg + libmp3lame 统一转成真正的 MP3（44.1 kHz / 96 kbps），避免 Android 依后缀把 `audio/mpeg` 喂给 MP4 容器：开机进入桌面 5.85 s → `assets/sfx/boot.mp3`（71,052 B）；锁屏 4.18 s → `assets/sfx/lock.mp3`（50,990 B）；断开电源（电源适配器）6.13 s → `assets/sfx/power.mp3`（74,500 B）。三段共约 190 KB，随 `aapt2 link -A assets` 打包。
- **为什么不用 `<audio>`**：`configureWebView` 里 `setMediaPlaybackRequiresUserGesture(true)` 会挡住无手势播放，而「生成失败」恰恰没有手势。改为原生 `MediaPlayer` + `AssetFileDescriptor` 播放 assets；`Bridge.playSound(name)` 只接受 `boot` / `lock` / `power` 三个符号名，白名单映射到 `SFX_FILES`，不暴露文件路径；`setOnCompletionListener` / `setOnErrorListener` 自动 `release()`，`onDestroy` 与 `setSoundEnabled(false)` 会 `stopSfx()`。
- **触发点**：`app.js` 新增 `SFX` 白名单、`soundEnabled()`、`playSfx(name)`、`applySoundEnabled(value, silent)`；`settings.soundEnabled` 默认 true，旧状态缺字段时迁移为 true。冷启动默认终末地、从简约切回终末地 → `boot`；离开终末地切到简约 → `lock`；终末地模式下 `finishWithError` 的任何错误码 → `power`。简约模式的失败不出声。三种提示音都经过 `playSfx` 这一个门，受总开关统一控制。
- **总开关**：设置 → 界面音效 → 音效总开关（`#sfx-switch`），状态存本机，并同步到原生 `Bridge.setSoundEnabled(boolean)`；关闭时立刻停掉正在播放的音。`mock-bridge.js` 增加 `playSound` / `setSoundEnabled` / `resetSfx` 打桩，记录 `window.__MOCK_SFX__` 与 `window.__MOCK_SOUND_ENABLED__`，仅桌面预览使用、不进 APK。
- **测试**：E2E 新增第 28 组 13 项断言（冷启动 boot、离开 lock、进入 boot、终末地失败 power、简约失败静音、设置里有总开关、开关同步原生、静音后零音效、恢复后音效回来），并把「设置里有三个开关」的旧断言改为四个；E2E 365 项、tavern-kit 106 项、API 36 项、`verify_apk.py` 135 项通过。静态校验新增 8 项：三个 MP3 条目存在且魔数为 ID3 / MPEG sync、大小合理；DEX 含 `playSound` / `setSoundEnabled` / `appSoundEnabled` 与三条 asset 路径；`app.js` 含 `playSfx` / `soundEnabled` / `sfx-switch` 与三段中文提示音名；versionCode 22 / versionName 1.8.0。
- **版本**：`1.8.0` / versionCode `22`（`build.ps1` 与 `AndroidManifest.xml` 两处同步）；APK 916,045,324 B，SHA-256 `bca81a2f70802a6ffae822c827d85a465aaccc1f698cd89aa789e249bc1de5b5`。v1.7.0 产物已归档到 `old-dist/`。
- **未验证**：`MediaPlayer` 在真机上的解码、音量通道（`USAGE_MEDIA` + `CONTENT_TYPE_SONIFICATION`）、与其他媒体的焦点冲突、以及应用退到后台时是否继续播放，均只有桌面与静态证据。

### 3.23 v1.9.0 移除 ChatLM T5 内核 / 统一 Qwen decoder-only 内核

- **删除范围**：`app.js` / `mock-bridge.js` 模型目录、`MainActivity` 的 `MODEL_CHATLM` 与 `MODELS`、`PromptBuilder.buildFor` / `buildText2Text`、`starbell_jni.cpp` 的 `encdec` / `dec_start` 字段与 `generate_encdec()`、`build.ps1` / `package_apk.py` 的第二个内置模型、`deps/ChatLM-mini-Chinese-f16.gguf`（360 MB）与两个转换脚本（都移到 `D://dsh-go-work//chatlm-removed//` 归档，未直接删）。
- **重编译**：复用已有 CMake 缓存（`D://dsh-go-work//native-build//{arm64,armv7}`，源目录指向 `app/src/main/cpp`，NDK 28.2.13676358 / CMake 3.22.1），增量编译 + `llvm-strip --strip-unneeded`，两个 `.so` 均不再含 `enc-dec generation` 字符串。
- **统一提示词**：不再按模型分派，两条生成路径都走 `PromptBuilder.build()` 的 ChatML；`PROMPT_TOO_LONG` 文案去掉 ChatLM 字样。
- **测试**：E2E 第 25 组改成「模型库只剩两个 Qwen 内核」；`verify_apk.py` 新增「assets/model 只有一份 GGUF」「DEX 无 ChatLM id / buildText2Text」「两个 `.so` 不含 T5 分支」三项，并更新两个 `.so` 的大小与 SHA-256。静态 **133 项**、E2E **361 项**通过；按用户要求未重跑与本次改动无关的 tavern-kit / API 测试。

### 3.24 v2.0.0 WebView → GeckoView

- **内核替换**：`android.webkit.WebView` 换成 `org.mozilla.geckoview.GeckoView`（128.0.20240725162350）。新增 `GeckoHost` 门面类，暴露与 WebView 同名的方法（`loadUrl` / `evaluateJavascript` / `setBackgroundColor` / `onResume` / `onPause` / `stopLoading` / `destroy`），MainActivity 其余引用基本不动。
- **JS 桥接**：GeckoView 无 `addJavascriptInterface` 也无 `evaluateJavascript`（128）。新增 `gecko-bridge.js`：UA 含 GeckoView 时安装 `window.DshGoLite`，32 个方法用 `window.prompt("__dshgo__"+JSON)` 同步调用；`onTextPrompt` 解码后反射调用 Bridge，同步 getter 返回 JSON 结果；Java→JS 事件压队、页面每 40ms `prompt("__dshgo_poll__")` 取回执行。Node 模拟验证了同步 getter 与调用转发。
- **构建**：Java 源码从 `-source 8` 改为 17（GeckoView class major 61）；geckoview classes.jar + androidx.annotation/collection/core/lifecycle + kotlin-stdlib 一起过 d8（classes.dex 4.9 MB）；GeckoView 12 个 JNI 库按 ABI 复制进 `lib/`，omni.ja 进 `assets/`；manifest 新增 GeckoView 子进程 service（tab0-39 + gpu/media 等）与 3 个权限。
- **资源 URL**：`file:///android_asset/ui/index.html` 映射为 `resource://android/assets/ui/index.html`，CSP 放行 `resource:`；导航委托拦截 http/ws 保持离线边界。
- **文件选择**：GeckoView 的 `<input type=file>` 不走 WebChromeClient 的 `onShowFileChooser`，改由 `PromptDelegate.onFilePrompt` 打开系统 `ACTION_GET_CONTENT`（请求码 4110），`onActivityResult` 把选中的 `Uri[]` 交回 `onFileResult`，再 `FilePrompt.confirm(context, uris)` 完成挂起的 `GeckoResult`；取消或销毁时 `dismiss()` 释放，角色卡导入正常。原生图片选择（`pickImage` 桥）不变。
- **清理**：MainActivity 移除全部 `android.webkit` import 与旧的 `ValueCallback` / `onShowFileChooser` 遗留回调（仅保留 `@JavascriptInterface` 注解）；`getDeviceInfo().webViewVersion` 改报 GeckoView 版本（128.0.3）并附 `engineName: "GeckoView"`，前端旧内核告警判定不再误报系统 WebView。
- **测试**：静态 141 项、E2E 361 项、gecko-bridge Node 模拟通过；未重跑 tavern-kit / API（与本次无关）。**GeckoView 未在真机运行**：子进程启动、prompt 桥的实时行为、resource:// 加载、首帧渲染都需实机确认。
- **产物**：APK 676,189,514 B（644.86 MiB），SHA-256 `27c9bee01b8f688605726d04160fd7e412fc6e2df8a5f511d9619ba960e15116`。

## 4. 构建
```powershell
# 图标：从 scripts/icon-source.png 重新生成 mipmap / 自适应层 / 品牌图
python scripts\make_icons.py
# 安装模型（如果 deps 中没有）；校验大小与 SHA-256
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\fetch-model.ps1
# 生成 APK
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build.ps1
```

- 本轮构建命令：`powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\build.ps1`（默认 `-WorkDir D:\dsh-go-lite-build`，脚本内置 SDK/JDK 探测）；版本号写在 `scripts/build.ps1` 与 `app/src/main/AndroidManifest.xml` 两处，改版本时必须同步。`dist` junction 仍指向 `D:\dsh-go-work\dist-v070`（目录名沿用 v0.7.0），v1.4.0 产物放在其中，旧 v1.3.0 及更早产物已移入 `D:\dsh-go-work\old-dist`。
- 从 `app/src/main` staging 到 ASCII `D:\dsh-go-lite-build`，aapt2 → javac → d8 → Python 无损打包（DEX、lib、ZIP_STORED 模型）→ zipalign → apksigner。
- 构建脚本自动打包 `prebuilt/arm64-v8a/libstarbell.so` 与 `prebuilt/armeabi-v7a/libstarbell.so`，**无需 NDK / Flutter / Gradle**。
- 原生库来自上一阶段：arm64 由 llama.cpp v1.2.0（android-26）构建并 strip；armv7 用同一份源码 + NDK r27.3 / CMake 4.5.1，其中 `unicode-data.cpp` 在 `-O3` 下超时，单独改用 `-O0` 后链接。
- 旧 keystore 在 `D:\dsh-go-lite-build\apk\dshgo-release.jks`（口令 `dshgo-local`，alias `dshgo`）；**更新 APK 时保留它**，否则签名变化需要卸载重装。证书 DN 仍写 `CN=DSH Go Lite`，这是为了覆盖升级刻意保留的旧证书。

## 5. 尚未验证 / 已知限制（请务必看）

1. **没有 Android 真机或模拟器运行记录**：JNI 实际生成、首次解压、内存峰值、发热、速度、WebView 渲染、woff2 字体、键盘行为、软键盘 resize、后台、横竖屏均未在设备上实测。**32 位 `armeabi-v7a` 库只做了 ELF32/ARM、JNI 导出、哈希与打包校验**；32 位默认 2 线程/1024 上下文只通过 mock 验证。
2. **API 端口的真机链路未验证**：`ServerSocket` 在 Android 上绑定端口、`INTERNET` 权限实际行为、adb forward、LAN 访问、后台保活只经过代码审查 + 编译 + 桌面协议测试。
3. **FFI/JNI 壳复用来源**：`libstarbell.so` 来自上一阶段构建的 Starbell 工程；新 APK 的首次运行没有真机证据。
4. **不是上游 Flutter 的直接修改版**：原因与取舍见 [UPSTREAM-REVIEW.md](UPSTREAM-REVIEW.md)。
5. **“解除限制”不是上游的手机操控解锁**：v1.7 起同时作用于提示词与解码层的拒绝开场拦截（回滚 KV、换种子重采样），不改变模型权重、不能保证每次都能满足请求，真实模型上的拒绝边界未在设备上测过。
6. **酒馆为精简实现**：仅常用 SillyTavern 字段 + PNG/JSON 导入；无世界书、群聊、正则、分支、Live2D、HTML 卡，不提供导出。
7. **模型能力有限**：0.8B、4-bit、CPU；回答可能不准确、重复或遗忘。
8. **性能与资源**：未测量；建议 4 GB RAM 以上、预留约 1.5 GB 存储。
9. **字体与设计资源**：两套界面都用 `DSH Sans SC` / `DSH Tech`（SIL OFL 1.1）；如字体损坏或 WebView 不支持 woff2 会回退系统字体；应用内图标为 Remix Icon 4.5.0（Apache-2.0）。
10. **网络**：UI 的 CSP 为 `connect-src 'none'`，WebView 不发请求；`INTERNET` 权限用于本地 API 端口、模型下载，以及可手动开启的联网搜索（原生层向 Tavily 发检索关键词）。默认关闭时不访问外部网络；开启后只发送检索关键词，不发送对话历史。真机抓包未做。
11. **动效未在真机验证**：等高线漂移/流光、入场过渡只在 Edge 无头里验证 `animation-name` / computed style；真机帧率、耗电、热量与省电收益未测。
12. **液态玻璃风格已在 v0.7.1 移除**：原 `glass.css` 的玻璃规则全部删除，仅剩 `theme.css`（Monet 主题 + 共用组件 + 简约）与 `endfield.css`；`preview-cards.js` 演示截图与 `22-contours-motion.gif` 为历史存留，其中旧玻璃截图已删除。真机上精简后 `theme.css` 的渲染未实测。
13. **流式与简洁度未在真机模型上验证**：首 token 延迟、逐字节奏与断连取消未实测；提示词与采样只能降低跑题概率。
14. **v0.5 莫奈取色未在真机验证**：各厂商 ROM 的 `WallpaperColors` 返回与广播行为、`ACTION_WALLPAPER_CHANGED` 投递、`RECEIVER_NOT_EXPORTED`、深色系统切换时序均未实测。
15. **2B RP 未做真机下载与推理**：只验证模型卡、URL/大小/SHA-256 配置与采样传递；1.27 GB 下载、约 2.6 GB 解压占用、4 GB 设备上的内存与速度未测。
16. **ChatLM（T5）内核已移除**：该模型从未在真机或宿主上成功运行，v1.9.0 删除了 GGUF、T5 原生分支、扁平文本提示构造器与转换脚本，并重新编译两个 ABI（静态检查确认 `.so` 内不含 `enc-dec generation` 路径，DEX 与 `app.js` 无 ChatLM 符号）。**重新编译后的 Qwen decoder-only 内核仍未在真机上运行过**，需实机确认加载与生成。
17. **v0.6 终末地风格未在真机验证**：启动器上的自适应图标裁切与 monochrome、Android WebView 下的中文字距与字重、深色主题切换、滚动与软键盘叠放、莫比乌斯前景在圆形/方形掩码下的构图都只通过 Edge 无头截图与静态检查确认。
18. **风格迁移**：旧状态（无 `styleDefault` 标记）升级时一次性落到终末地；之后手动选择会保留。真机升级路径未实测。
19. **v0.7 联网搜索未在真机验证**：`webSearch` 线程、Bing RSS 在手机网络下的可达性/延迟/限流、`openExternal` 跳系统浏览器、来源列表在 WebView 下的换行与点击区域都只有桌面 mock 与静态检查；0.8B 对【联网检索】块的引用准确度未实测。
20. **v0.7 解除限制重试未在真机模型上验证**：`looksLikeRefusal` 基于中文拒答句式匹配，真实 Qwen 输出可能不命中（漏判）或对以“抱歉/很遗憾”开头的正常回答误判一次重试；每条消息最多重试一次，重试仍拒答会原样显示。
21. **v0.8 朗读与分享未在真机验证**：`TextToSpeech` 是否可用、是否有中文语音包、语音是否自然、朗读长文本时的截断（上限 3000 字）、系统分享面板能否拉起，都只有桌面 mock 验证；留白界面在真机 WebView 下的渲染、底部标签栏与软键盘/安全区的叠放同样未实测。
22. **v1.0 Tavily 未在真机验证**：Android 网络栈访问 `api.tavily.com` 的可达性/延迟、内置 Key 的额度与限流阈值（Key 写在 APK 里，任何人反编译都能拿到，公开分发前应换成自己的 Key 或改为用户自填）、自定义 Key 输入框在软键盘下的表现、长对话分页滚动的锚点定位都只有桌面验证。
23. **v1.1 对话记录未在真机验证**：抽屉的滑入动画与触控手感、多段会话在真机 localStorage 下的容量（每段最多 1.6 万字，会话多了要留意存储上限）、旧版 `chat.messages` 状态迁移到 `chat.sessions` 的真机升级路径都只有无头 Edge 验证。
24. **v1.2 文件选择器与聊天背景未在真机验证**：`onShowFileChooser` / `onActivityResult` 的完整链路、不同 ROM 文件选择器返回 URI 的可读性、`BitmapFactory` 解码大图的耗时与内存峰值、背景图渲染与滚动性能都只有无头 Edge + mock 验证；聊天背景占 WebView localStorage（单独键 `dshgo_lite_bg_v1`），压缩后 ≤360 KB 的 JPEG（base64 约 480 KB），与主状态合计仍远低于配额但未在真机测。
25. **v1.3 Markdown 未在真机验证**：旧版 Android System WebView 的 CSS 支持（`overflow-x` 滚动、`::marker`、`tab-size`）、长代码块 / 宽表格的横向滑动手感、流式重排时的滚动跟随与性能都只在无头 Edge（Chromium）里验证；渲染器只转义原文后生成固定标签，但未做过独立模糊测试。

## 6. 上游 Flutter 构建验证（2026-12-19 晚，成功，非最终品）

- 工具链：Flutter 3.47.7 / Dart 3.13.5；Android SDK 在 ASCII 路径 `D:\android-sdk`；Gradle 9.3.1、AGP 9.1.0、Kotlin 2.4.0。
- 源码：AtomGit 镜像浅克隆，commit `19fe13d`，versionName 2.1.1；`flutter pub get` 成功（176 个依赖），业务源码未修改。
- runtime：从官方 v2.1.2 APK 还原，不是从源码重建。
- 成功命令：`flutter --no-version-check build apk --debug --flavor arm64 --target-platform android-arm64`（418.1s）。
- 产物：`D:\dsh-go-work\upstream-release\dsh-go-2.1.1-debug-arm64.apk`，385,629,254 B，SHA-256 `36a8a399c4193604c15d9d5c0c7e5b207ea8152ca357c1f9a9fc1441fb4b6a45`；仅 arm64-v8a，debug 签名，未真机运行。
- 构建卡点修复：Gradle 阿里云镜像、Flutter 降级、sqlite3 hook 镜像、SDK 迁至 ASCII 路径、runtime 路径修正。证据：`docs/test-results/upstream-flutter-build.txt` 与 `.log`。
- **未验证 / 非最终品**：未改上游业务代码，仍含全部上游功能、没有本地 Qwen/API/两套界面/解除限制/无预置人物改造；runtime 不支持 32 位。当前可安装交付是 **INVELTA v1.8.0**。
