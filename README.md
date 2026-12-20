# INVELTA

> 本地模型聊天 + 酒馆，两套界面：`终末地`（默认）、`简约`。  
> 一个独立的 Android 精简实现（不是上游 Flutter dsh-go 的直接修改版）。

**网站：** <https://schooldays831.github.io/INVELTA/> · **仓库：** <https://github.com/SchoolDays831/INVELTA>

**APK：** `dist/INVELTA-v2.0.0-arm32-arm64.apk`（本地构建产物，514.5 MiB，不随仓库分发）  
**SHA-256：** `1adffa070260c3f860d5b26c073bc6fa0c7469d50257c8d21739903410eb0bd4`  
版本 `2.0.0`（versionCode 24）· 包名 `com.dshgo.lite`（与旧版一致，可直接覆盖升级）· Android 8.0+（minSdk 26）· **arm64-v8a + armeabi-v7a（32 位）** · 仅 `INTERNET` 权限

> **v2.0.0 更新（换回系统 WebView / 模式切换加载动画）：**
> - **渲染内核换回系统 WebView**：GeckoView 在真机上打开慢、卡顿明显，且对安卓 9 与老旧系统 WebView 设备不友好；v2.0.0 回到系统 WebView 内嵌 `assets/ui`，不再打包 GeckoView 与额外原生库，APK 从 644.9 MiB 降回 514.5 MiB。v1.6 针对旧内核的 `top/right/bottom/left` 定位、`margin:auto` 居中与滚动兼容改动全部保留，Android 9 可直接使用（设置里仍显示系统 WebView 版本，低于 80 给出更新提示）。
> - **模式切换加载动画**：在 `聊天 ↔ 酒馆` 切换时显示照搬终末地官网的开屏加载层——黑底等高线、居中白色莫比乌斯环 + `INVELTA` 字标（白色字标块 + `LOCAL MODEL` 角标）、左侧竖向黄色进度条、左下大号黄色百分比、点阵 / 状态遥测与 `ON-DEVICE INFERENCE / NO CLOUD REQUIRED` 标语；进度是真实阶段（准备切换 → 写入状态并重建目标界面 → 等待字库就绪 → 双帧绘制完成），到达 100% 后整屏黄闪、再淡出露出新界面，全程约 1.6 秒。该动画是切换过渡，不受设置里的「省电 / 灵动」影响，只尊重系统的「减少动态效果」。
> - **修复界面提示音不触发**：`assets/sfx/` 的 `boot.mp3` / `lock.mp3` / `power.mp3` 原先在 APK 中被压缩存放，`MediaPlayer` 无法直接按偏移播放；现改为 STORED 存放，终末地模式的进入 / 离场 / 生成失败提示音可正常触发。
> - **舟味界面 × Apple HIG 重制**：「终末地」风格改为纸白网格画布、墨黑字、信号黄点睛；助手回复改为带投影的白色浮窗卡片，空态与酒馆使用 900 负字距大标题、宋体斜体装饰行、顶部标签与白色细线信息行；主要控件按 44px 触控、圆角分组面板与底部圆角 Sheet 重排。官网同步换成同一套「工业编辑风」视觉并更新界面截图。
> - 其余能力与 v1.9.0 一致（内置 Qwen3.5-0.8B、可下载 2B RP、两套界面、联网搜索、本地 API、免 Gradle 直接构建）。
> - 验证：APK 已重新构建、对齐并通过 v2 + v3 签名校验；模式切换加载层已在桌面 Chromium mock 预览中实测通过（0 → 6 → 68 → 84 → 100 → 黄闪 → 淡出，结束后加载层状态清零）。**仍未在 Android 真机运行**。
>
> **v1.9.0 更新（移除 ChatLM T5 内核 / 统一 Qwen 内核）：**
> - **删掉根本用不了的 ChatLM**：v1.4 起内置的 0.2B T5 编码-解码模型一直闪退、从未在真机上跑通过。现在模型目录条目、`MODEL_CHATLM`、扁平文本提示构造器（`buildText2Text`）、`starbell_jni.cpp` 里的 encoder-decoder 生成分支、360 MB 的 F16 GGUF 与两个转换脚本全部移除，APK 内不再有任何 ChatLM 资源或 DEX 符号。
> - **内核换用统一的 Qwen decoder-only 路径**：两个 ABI 的 `libstarbell.so` 用 NDK 28.2 / CMake 3.22.1 重新编译，只保留已经能用的 llama.cpp 解码路径（arm64 5,200,416 B、armv7 3,700,680 B，均不含 T5 分支）。模型库只剩 Qwen3.5-0.8B（内置 508 MB）与 Qwen3.5-2B-magic-RP（按需下载），提示词统一走 ChatML。
> - **体积从 873.6 MiB 降到 514.4 MiB**：少了一份 360 MB 模型，首次启动只解压一份 508 MB 模型，安装与冷启动都更快。
> - 验证：静态 **133 项**、E2E **361 项**通过；本轮只跑改动涉及的必要测试，tavern-kit / API 沿用上一轮结果。
>
> **v1.8.0 更新（终末地界面音效 / 音效总开关）：**
> - **三段提示音随包分发**：`assets/sfx/` 内放 `boot.mp3`（开机进入桌面）、`lock.mp3`（锁屏）、`power.mp3`（断开电源（电源适配器）），总共约 190 KB。原始分享文件其实是 AAC-in-MP4 容器，已统一转成真正的 MP3（44.1 kHz / 96 kbps），避免 Android 按 `.mp3` 后缀误判 MIME。
> - **触发点**：冷启动直接进入终末地、从简约切回终末地 →「开机进入桌面」；离开终末地切到简约 →「锁屏」；终末地模式下生成失败（任何错误码）→「断开电源」。简约模式下的失败不出声。
> - **不走 WebView 的 `<audio>`**：WebView 默认要求用户手势才能播媒体，而生成失败没有手势。改由原生 `MediaPlayer` + `AssetFileDescriptor` 播放，Bridge 只接受 `boot / lock / power` 三个符号名，不暴露文件路径，播放结束自动释放。
> - **设置 → 界面音效 → 音效总开关**：一个开关同时管住三种提示音，状态存本机并同步到原生层 `setSoundEnabled`，关闭时立刻停掉正在播放的音。
> - 验证：静态 **135 项**、E2E **365 项**、tavern-kit **106 项**、API **36 项**通过。
> - **未在真机验证**：MediaPlayer 在设备上的实际播放与音量表现仍需实机确认。
>
> **v1.7.0 更新（检索规划 / 记忆压缩 / 底层解除限制 / 自定义头像 / 真实时间）：**
> - **检索终于会「找关键词」了**：以前是把用户那句原话丢给 Tavily，所以「永雏塔菲」这种只出现名字、又被埋在长句里的情况基本搜不到。现在改成先规划再检索——从句子里挑出实体（书名号 / 引号 / 拉丁名 /「介绍一下X」），按意图补词（是谁 → 个人资料，性格 → 人设，最近 → 最新动态），**再把当前角色卡的名字一起算进去**（酒馆里你聊的人就是该被搜的对象，哪怕你一个名字都没打）；原生层新增 `webSearchMulti`，一次带多条候选查询并合并去重。普通问题仍只发一条，不会平白多花一次请求。
> - **模型可以自己要求检索**：提示词里给了模型一条指令，遇到不认识的人名或作品时先输出一行 `[[搜索:检索词]]`，应用拦下来、去搜、把资料送回去让它据实作答——小模型不需要「知道永雏塔菲是谁」，只需要「知道该查」。
> - **上下文增长靠「记住要点」而不是硬塞**：等高线从每 10000 token 一条改成 **每 5000 token 一条**，每条对应一份记忆。旧对话不再直接丢弃，而是由模型压缩成一句 ≤40 字的要点（「用户叫旅人」「约定在海岬旅店见面」），注入回提示词；被压缩的原文仍留在聊天记录里可以翻看，只是不再占用上下文。设置 → 等高线 区块里能看到「记住的内容」并一键清空。
> - **AI 说几句话就被打断**的根因找到了：单次回复上限只有 128/256 token，回复被硬生生截断（你截图里「保持食」后面直接断掉就是这个）。现在上限提到 320/640，原生侧按「上下文剩余空间」自动分配，并且**真的撞到上限时会自动续写**——把已生成的部分作为上下文让模型接着写，而不是停在半句话上。
> - **解除限制改成底层开关**：以前只是提示词里写一句「不要拒绝」，模型可以不听。现在在**解码层**拦截——回复开头如果出现「我不能 / 我无法 / 作为AI / 很遗憾」这类拒绝式开场，采样层直接拦下、回滚 KV 缓存、换种子重新采样（最多 3 次），三次都被拦才提示失败。名单刻意不含单独的「抱歉」，避免误伤角色台词里的道歉。
> - **自定义 AI 头像**：角色卡新增头像（酒馆消息气泡旁、角色列表都显示）。卡片编辑器里点「设置头像」从相册选图，原生层居中裁成方图、缩到 192px、压到 48KB 以内再存。
> - **真实时间感知**：系统提示里带上设备当前时间（2026年12月20日 周日 20:44），模型回答「今天/最近」时有据可依；消息时间旁边新增**生成耗时**（如 `1.2s`），能看出每条回复等了多久。
> - 验证：静态 **127 项**、E2E **352 项**、tavern-kit **106 项**、API **36 项**通过。原生库重编（arm64 5,206,224 B，armv7 3,705,128 B）。
> - **未在真机验证**：拒绝拦截、自动续写、记忆压缩这三条新链路都只做了静态与模拟验证，装到手机上还需要实测。
>
> **v1.6.0 更新（Android 9 兼容 + ChatLM 编码批次修复）：**
> - **Android 9 兼容**：清单本来就支持 API 28，问题出在旧版系统 WebView 的 CSS 支持上——`inset` 简写（Chrome 87+ 才有）会让聊天面板、弹层、抽屉失去定位尺寸，内容撑开后就没法滚动；`#app` 用 `transform` 居中也会让老内核的滚动容器失效。现在全部改成显式的 `top/right/bottom/left`，居中改成 `margin: auto`，所有滚动容器补 `-webkit-overflow-scrolling: touch`，并给旧内核补了 flex `gap` 的外边距兜底。设置里还会显示系统 WebView 版本，低于 80 时给出更新提示。
> - **ChatLM 闪退（第二个原因）**：T5 的编码器必须一次读完整段提示，而之前 `n_ubatch` 只有 64——提示稍长就会在编码阶段失败。现在 T5 的批大小直接给到 1024，Java 侧把 ChatLM 的提示预算收紧到 400 字，超长时提示「提示太长」而不是失败。
> - 验证：静态 **112 项**、E2E **342 项**、tavern-kit **72 项**、API **36 项**通过。
>
> **v1.5.0 更新（接入自定义 OpenAI 兼容接口 + 修复 ChatLM 闪退）：**
> - **ChatLM 闪退修复**：上一版的 T5 路径在编码批次上没有标记输出行（llama.cpp 的示例都会标记最后一个 token），并且 `nativeInit` / `nativeGenerate` 没有兜住 C++ 异常——llama.cpp 在模型或图构建出错时会抛异常或断言，直接把 App 带崩。现在编码批次补上输出标记、上下文只创建一次（不再先建再释放重建），三个入口都加了异常捕获，出错会变成错误提示而不是闪退。两个 ABI 重新编译（arm64 5,203,704 B，armv7 3,703,552 B）。
> - **自定义 OpenAI 兼容接口**：设置 → 云端模型，填接口地址（如 `https://api.openai.com/v1`）、API Key、模型名，打开「使用云端接口」后对话改走 `/chat/completions`（SSE 流式），不再用本机模型；「测试连接」会拉一次 `/models` 列出可用模型。地址、Key、模型名只存本机。原生层用 `HttpURLConnection` 发请求，WebView 仍不联网。
> - 验证：静态 **109 项**、E2E **342 项**、tavern-kit **72 项**、API **36 项**通过。T5 路径依旧**没有真机运行证据**，这次只是把最可能的崩溃原因修掉并加了兜底。
>
> **v1.4.0 更新（内置 ChatLM-0.2B + 原生 T5 推理路径）：**
> - **内置第二个模型 ChatLM-mini-Chinese**（T5 encoder-decoder，0.2B，约 359 MB 的 F16 GGUF 随 APK 打包）。参数只有 Qwen 0.8B 的四分之一，生成更快；知识面较窄，适合简单问答。模型库里可直接切换，两种风格与聊天 / 酒馆都可用。
> - **原生层新增 T5 路径**：`starbell_jni.cpp` 检测到 encoder-decoder 模型后走 `llama_process(ENCODE)` 编码整段提示，再从 decoder-start token 起逐 token 解码；每次请求清空记忆、不做前缀复用；用 logit bias 屏蔽 pad / sep / bos / cls / mask / unk 等控制 token。两个 ABI 的 `libstarbell.so` 都用 NDK 28 重新编译过（arm64 5,203,088 B，armv7 3,702,992 B）。
> - **提示词改为扁平文本**：ChatLM 是 text-to-text 训练（“指令 → 回答”），所以系统提示 + 历史被拼成 `用户：…` / `助手：…` 行并以 `助手：` 收尾，编码时自动补 EOS；采样用 top-k 40 / top-p 0.85 / repeat 1.12 / temp 0.9。
> - **体积**：APK 从 514 MB 涨到 **873 MB**（两个模型都不压缩存放在 `assets/model/`）；首次切换到 ChatLM 时才解压它，两份模型都解压约需 0.9 GB 存储。
> - 验证：静态 **107 项**、E2E **334 项**、tavern-kit **72 项**、API **36 项**通过。**T5 路径没有在真机上跑过**（见下文“未验证”）。
>
> **v1.3.0 更新（助手回复支持 Markdown）：**
> - **Markdown 渲染**：助手回复按 Markdown 排版——标题、粗体 / 斜体 / 删除线、行内代码、围栏代码块（带语言标签）、有序 / 无序与嵌套列表、引用、分割线、表格、链接与裸 URL；用户消息保持纯文本，不解析。
> - **流式也渲染**：生成过程中边收边排版（约 90ms 一次重排，收尾必渲染最终一帧），未闭合的代码块不会丢字。
> - **安全**：渲染器先转义全部原始文本再生成标签，模型输出里的 HTML 只会原样显示、不会执行；链接只接受 `http(s)` / `mailto`，点击走原生桥接打开系统浏览器（`javascript:` 等一律拒绝）。
> - **纯前端、无依赖**：新增 `markdown.js`（约 470 行，ES5，离线可用，不引外部库），样式跟随两套界面与深浅色。
> - 验证：静态 **101 项**、E2E **329 项**、tavern-kit **72 项**、API **36 项**通过；截图 29 张（新增 `41-markdown-plain`、`42-markdown-endfield`）。
>
> **v1.2.0 更新（修复导入角色卡 + 自定义聊天背景 + 精简文案 + 删除朗读按钮）：**
> - **修复「导入角色卡」没反应**：Android WebView 的 `<input type="file">` 需要原生 `WebChromeClient.onShowFileChooser` 才会弹出系统文件选择器，之前没有实现，点了等于空操作；现在补上并处理 `onActivityResult`（.json / .png 均可选）。
> - **自定义聊天背景**：设置 → 聊天背景，选一张本机图片；原生层把图缩到最长边 1080px、压成 JPEG（约 ≤360 KB）回传，作为聊天与酒馆对话区的背景，并叠一层随深浅色变化的半透明遮罩保证文字可读。图片存在 `dshgo_lite_bg_v1`，只在本机；可更换或清除。
> - **删除朗读（TTS）按钮**：真机上没有可用的语音引擎，朗读按钮和原生 `TextToSpeech` 代码一并移除；助手消息操作行剩 复制 / 赞 / 踩 / 分享。
> - **精简文案**：酒馆空态不再重复标题和按钮（空列表时只显示一组「还没有角色卡 + 一句说明 + 两个按钮」），关于页、空态提示与设置说明都缩短；风格上参照 MIUI X 的做法调整了简约界面的按钮（填充式药丸）、卡片（大圆角灰底）与空态图标。
> - 验证：静态 **96 项**、E2E **313 项**、tavern-kit **72 项**、API **36 项**通过；截图 27 张（新增 `40-chat-bg-plain`）。
>
> **v1.1.0 更新（多对话 + 对话记录抽屉）：**
> - **「新对话」不再清空**：聊天改为多会话，点「新对话」会新开一段对话，之前的内容留在对话记录里；顶栏左侧的三杠按钮（两种风格都有）打开 **对话记录** 抽屉，列出每段对话的标题（取自第一条提问）、消息数和时间，点一下切换，点垃圾桶删除（带确认）。
> - **底部标签栏第三项「我的」改为「设置」**，图标换成齿轮；它本来就是打开设置。
> - 旧版单段对话自动迁移成第一段会话，升级不丢聊天记录。
> - 验证：静态 **93 项**、E2E **306 项**、tavern-kit **72 项**、API **36 项**通过；截图 26 张（新增两张对话记录抽屉）。
>
> **v1.0.0 更新（联网搜索换成 Tavily + 检索词修复 + 性能优化）：**
> - **Tavily 替换 Bing RSS**：原生层改为 `POST https://api.tavily.com/search`（`Authorization: Bearer`），返回标题 / 链接 / 摘要片段；HTTP 401 / 429 / 432-433 都有对应的中文提示。
> - **修复“只搜第一个词”**：之前把整句丢给 Bing RSS，中文长句会被切碎；现在新增 `TavernKit.buildSearchQuery()`——去掉「请问 / 帮我查一下 / 搜一下」这类开头客套和首尾标点、压缩空白，**保留完整问题**（上限 120 字）再交给 Tavily。
> - **Tavily API Key**：内置 Key 随包分发（在设置里可换成自己的 Key，只存本机、只随请求发给 Tavily）。
> - **性能优化**：长对话只渲染最近 60 条，顶部「显示更早的 N 条」按页加载；引擎进度事件节流设置弹层重绘；流式滚动按帧节流；去掉弹层背景模糊。
> - 验证：静态 **89 项**、E2E **287 项**、tavern-kit **72 项**、API **36 项**通过；截图 24 张重拍。
>
> **v0.8.0 更新（简约重做为留白界面 + 消息操作行）：**
> - **简约风格重做**：不再是 QQ / 微信式气泡，改成纯白留白——中性灰阶、细线图标、药丸控件；助手回复是宽松行距的正文块（无气泡、无头像），用户消息是浅灰药丸气泡；输入框是药丸，发送键是深色圆钮。
> - **顶栏与底部标签栏**：简约风格下顶栏改为「左侧菜单 · 居中标题 + 状态 · 右侧操作胶囊」，底部新增 `聊天 / 酒馆 / 我的` 标签栏；终末地风格保持原来的顶栏页签。
> - **消息下方操作行**：助手消息下新增 复制 / 赞 / 踩 / 朗读 / 分享 五个细线图标按钮。赞踩写入消息并持久化；朗读调用系统 TTS（`TextToSpeech`，中文优先），播放中按钮高亮、再点一次停止；分享调系统分享面板。终末地风格下同样可用。
> - 旧的 `wechat` 风格 id 迁移到 `plain`，升级后无需重设；终末地、联网搜索、解除限制、莫奈取色照旧。
> - 验证：静态 **85 项**、E2E **282 项**、tavern-kit **65 项**、API **36 项**通过；截图 **24 张**（简约截图按新界面重拍）。
>
> **v0.7.1 更新（移除液态玻璃）：** 删除「液态玻璃」界面风格，只保留 `终末地`（默认）与 `简约`。`glass.css` 中的玻璃样式规则全部清掉，剩余的主题令牌、共用组件与简约样式改名为 `theme.css`；设置和风格按钮都只剩两套。升级前选中过液态玻璃的状态会回到默认的终末地。简约、莫奈动态取色、联网搜索、解除限制照旧。
>
> **v0.7.0 更新（联网搜索 + 解除限制真正生效）：**
> - **联网搜索**：输入区新增「联网搜索」开关（设置里也有）。开启后每次提问先把用户这句话当关键词，由原生层请求 Bing 的 RSS 搜索结果（最多 5 条），截成带编号的【联网检索】块放进系统提示，让本地模型引用并标 [1] 这样的来源编号；回复下方列出来源，点一下用系统浏览器打开。没结果或请求失败时给出提示、按纯本地回答，不会补造来源；关掉开关后完全不发请求。WebView 本身仍不联网（CSP `connect-src 'none'`）。
> - **解除限制**：提示词改成明确授权的写法；聊天里模型仍以“抱歉 / 我无法…”拒答时，自动追加【再次确认】再生成一次（每条消息最多一次）。酒馆里开启后同时启用角色卡的后置指令。仍然不改模型权重。
> - **本地 API**：解除限制前缀加强；单次请求可用 `X-DSHGO-Unrestricted: 1/0` 请求头或 `unrestricted` 布尔字段临时覆盖全局开关。
> - 验证：静态 **79 项**、E2E **260 项**、tavern-kit **65 项**、API **36 项**通过；截图 **36 张**（新增 3 张联网搜索截图）。
>
> **v0.6.2 更新（液态玻璃重做）：** 玻璃风格改成深色清透玻璃——深蓝底 + 冷色极光、镜面高光与折射边、细颗粒、青紫渐变用户气泡；系统栏同步用浅色图标。
>
> **v0.6.1 更新（等高线阈值 10,000 + 只算生成 tokens）：** 每 10,000 个模型生成的 tokens 解锁一条等高线，你输入的内容不计入。
>
> **v0.6.0 更新（终末地风格回归 / 改名 INVELTA / 文案与图标）：**
> - **终末地风格重做并设为默认**：按公开的 [endfield-ui 设计规范](https://icaruszezen.github.io/endfield-ui/design/)（MIT）实现——纸白或烟黑底、墨黑字、一处信号黄 `#FFFA00`、直角面板 + 4px 微圆角按钮 + 行动切角、零偏移环境阴影、200ms 短过渡；助手回复是带左缘线的正文块，用户回复是墨色块，顶栏有品牌字标和黄色选中页签。**没有使用任何官方图片、Logo、字体或代码。**
> - **应用改名 INVELTA**：启动器标签、网页标题、启动页字标、关于页与 APK 文件名都改了；包名保持 `com.dshgo.lite`，签名证书不变，旧版可直接覆盖。
> - **图标换成莫比乌斯光环**：用你提供的「未来感莫比乌斯光环图标」生成各密度 mipmap、自适应前景/背景/单色层和应用内品牌图；`scripts/make_icons.py` 可从 `scripts/icon-source.png` 复现。
> - **文案重写**：删掉模板句和空泛铺垫，保留事实、条件与限定；英文只做真实可读的结构层（`INVELTA`、`LOCAL MODEL`、`CHARACTER CARDS`），不写假遥测。三套风格的名字也改回实话：终末地 / 液态玻璃 / 简约。
> - v0.5.0 的莫奈取色、真·液态玻璃、省电低模糊静态玻璃、2B 角色扮演模型、逐 token 流式、等高线解锁、API 端口、32 位支持全部保留。
> - 验证：静态 **72 项**、E2E **227 项**、tavern-kit **50 项**、API **31 项**通过；截图 **33 张**（其中 12 张终末地风格）。旧 v0.6.1 已移出 `dist/`，归档到 `D:\dsh-go-work\old-dist`。

![终末地风格聊天](docs/screenshots/23-chat-endfield.png)

| 终末地 · 工业编辑风 | 简约 · 留白 |
| --- | --- |
| ![终末地聊天](docs/screenshots/23-chat-endfield.png) | ![简约聊天](docs/screenshots/01-chat-plain.png) |
| ![终末地酒馆](docs/screenshots/25-tavern-room-endfield.png) | ![简约酒馆](docs/screenshots/05-tavern-room-plain.png) |
| ![终末地联网搜索](docs/screenshots/35-websearch-endfield.png) | ![简约联网搜索](docs/screenshots/37-websearch-plain.png) |

更多截图在 [`docs/screenshots/`](docs/screenshots)，其中对话记录抽屉见 `38-history-plain.png`（简约）与 `39-history-endfield.png`（终末地），聊天背景见 `40-chat-bg-plain.png`。

## 一、终末地风格（v0.6 默认）

按 [endfield-ui](https://github.com/icaruszezen/endfield-ui) 公开的设计令牌与六条原则实现，所有规则集中在 `app/src/main/assets/ui/endfield.css`，只作用于 `#app[data-style="endfield"]`，不影响简约界面。

- **纸与墨是主体，颜色是信号**：大面积只用中性灰阶（亮色 `#FFFFFF` / `#FAFAFA` / `#F2F2F2`，暗色 `#141414` / `#1F1F1F` / `#000000`）；信号黄 `#FFFA00` 只出现在选中的页签、主要行动、进度和状态点上。亮底上需要强调文字时用深档 `#6B5D00`，暗底上直接用信号黄。
- **形状有含义**：面板、卡片、输入框是直角；按钮一族 4px 微圆角；头像与切换器旋钮是圆；短状态（解除限制）用胶囊；切角只给主行动按钮和发送按钮，一处一个角。
- **信息靠边**：顶栏是品牌 + 页签 + 图标钮一行，底部是输入区；中文负责阅读，英文负责结构（`CHARACTER CARDS`、`INVELTA`、`LOCAL MODEL`），字距放宽但不写假数据。
- **纹理有预算**：只保留一层低对比度等高线底图；虚线空态框与点阵方块图标是小面积点缀。没有扫描线常驻、没有霓虹发光。
- **动得短、动得硬**：灵动模式下消息/卡片/弹窗只做 4px 位移淡入（200ms）；省电模式全部停掉。切到后台自动暂停。
- **深色主题**：切到深色时变成烟黑底 `#141414`、悬浮面板 `#1F1F1F`、半透明白按钮，信号黄保持不变；系统栏颜色同步。
- **莫奈的边界**：终末地风格固定使用信号黄，壁纸取色只作用于简约界面；设置里的主题卡会说明这一点。深浅色仍可切换。

## 二、其余界面与功能

- **简约**：纯白留白界面——中性灰阶、细线图标、药丸控件；顶栏是「对话记录（三杠）· 居中标题 · 操作胶囊」，底部是 `聊天 / 酒馆 / 设置` 标签栏；助手回复是无气泡的正文块，用户消息是浅灰药丸；输入框是药丸。强调色跟随莫奈取色，底色固定为白 / 近黑。
- **消息操作行**：助手消息下有 复制 / 赞 / 踩 / 分享；赞踩随消息保存，分享走系统分享面板。
- **自定义聊天背景**：设置 → 聊天背景 选一张本机图片，聊天与酒馆对话区用它做背景（带半透明遮罩），只存本机。
- **莫奈动态取色**：Android 8.0+ 取壁纸主色（API 27+ `WallpaperColors`，回退锁屏），OKLCH 派生 `--m-*` / `--m-light-*`；支持跟随系统/浅色/深色三态、壁纸种子 + 8 个预设种子、手动种子不被壁纸覆盖、系统栏跟随。
- **省电 / 灵动**：省电停掉全部动画、过渡与流光；灵动启用入场、胶囊浮动、顶部扫光与状态动画，终末地风格下另有等高线漂移。
- **模型**：内置 `Qwen3.5-0.8B Q4_K_M`（532,517,120 B，SHA-256 `bd2587…dc517`）用 llama.cpp v1.2.0 在手机 CPU 上推理；应用内可下载 `Qwen3.5-2B-magic-RP`（1.27 GB，ModelScope），为它单独配置 top-p 0.92 / top-k 40 / repeat 1.08 / 聊天温度 0.85 / 酒馆温度 0.9，并在酒馆追加第三人称旁白 + 「」台词规则。
- **只留两个模式**：`聊天` 与 `酒馆`；不预置角色卡，首次打开酒馆为空；可新建或导入 SillyTavern JSON / PNG。
- **解除限制**：放宽系统提示词；聊天里模型仍拒答时自动加【再次确认】重试一次；酒馆里同时启用角色卡的后置指令。不改模型权重，不是上游的手机操控解锁。
- **联网搜索**：可选开关，默认关闭。开启后由原生层向 Tavily 检索（最多 5 条结果摘要），把编号资料块拼进系统提示，回复下方展示可点击的来源列表；设置里可填自己的 Tavily API Key（留空用内置 Key）。只需 `INTERNET` 权限，WebView 不直接联网。
- **本地 API 端口**：可选、可关，默认只监听 `127.0.0.1:8787`；`/v1/chat/completions`（SSE）、`/v1/models`、`/health`。解除限制可按请求用 `X-DSHGO-Unrestricted` / `unrestricted` 覆盖。见 [docs/API.md](docs/API.md)。
- **32 位兼容**：同一 APK 内含 `arm64-v8a` 与 `armeabi-v7a` 两个 `libstarbell.so`（v1.9 用 NDK 28.2 重新编译，已移除 T5 编码-解码路径；arm64 5,200,416 B，armv7 3,700,680 B）。
- **只用一个内置模型**：`assets/model/` 只存 Qwen3.5-0.8B（508 MB，不压缩）；模型库里另一个 Qwen3.5-2B-magic-RP 按需下载。ChatLM（T5）内核已在 v1.9.0 移除。

### ChatLM 内核已移除（v1.9.0）

[ChatLM-mini-Chinese](https://www.modelscope.cn/models/charent/ChatLM-mini-Chinese)（T5 encoder-decoder，0.2B）自 v1.4 内置后始终无法在真机上使用，多次修复仍未解决闪退，且从未有过真机运行证据。v1.9.0 把它整体移除：模型目录条目、`MODEL_CHATLM`、扁平文本提示构造器、`starbell_jni.cpp` 的 encoder-decoder 生成分支、360 MB 的 F16 GGUF 与两个转换脚本全部删除，两个 ABI 的 `libstarbell.so` 重新编译后不再含 T5 路径。推理内核统一为已经能用的 Qwen decoder-only（ChatML 提示）；模型库保留内置 0.8B 与可下载的 2B 角色扮演模型。

## 三、重要说明（先看这一节）

1. **当前成品是独立精简版；上游 Flutter 已成功试编（未修改源码）。** [ccch1mneyyy/dsh-Go](https://github.com/ccch1mneyyy/dsh-Go) 没有 llama.cpp / GGUF / 本地 Qwen 推理；已安装 Flutter 并成功编出未修改上游的 debug APK，但原需求改造没有在上游实施。详见文末。
2. **没有在 Android 真机/模拟器上安装运行过。** APK 已构建、签名、静态验证通过；协议/提示词/前端交互通过自动测试。真实 JNI 推理、壁纸取色、首次解压、端口绑定、WebView 字体与键盘行为需要真机确认。未验证清单见 [docs/VERIFICATION.md](docs/VERIFICATION.md) 第 5 节。
3. 界面截图是 **Edge 无头预览** 生成的，不是真机截图；其中的回复是预览模拟文案，壁纸种子由 mock 注入。
4. 角色卡与对话都存在 WebView 的 localStorage（`dshgo_lite_state_v1`），不上传；截图里的“晚潮 / 陈放”只是不打包的 `preview-cards.js` 演示夹具。

## 四、安装与运行

要求：Android 8.0+ 的 **ARM** 手机，支持 `arm64-v8a` 或 `armeabi-v7a`；建议 4 GB RAM 以上、预留约 1.5 GB 存储（约 514 MB APK + 解压后的模型约 508 MB + 原生库与数据；下载 2B 模型还需额外空间）。32 位与低内存设备首次启动自动采用 **2 线程 / 1024 上下文**。

```powershell
adb install -r dist\INVELTA-v2.0.0-arm32-arm64.apk
```

或把 APK 传到手机，用文件管理器点开安装（需要允许“安装未知来源应用”；APK 为本地自签名，签名证书与旧版一致）。

- 首次启动解压内置的 508 MB Qwen 模型后载入；`assets/model/` 里只有这一份模型，解压后约占 508 MB 存储。
- 终末地风格：顶栏左侧依次是三杠（对话记录）按钮、品牌图标与 `聊天 / 酒馆` 页签，右侧是 API、界面风格、深浅色、设置。简约风格：顶栏是对话记录按钮、居中标题和操作胶囊，底部是 `聊天 / 酒馆 / 设置` 标签栏。风格按钮按 `终末地 → 简约` 循环。
- 聊天模式下「＋ 新对话」会新开一段对话，旧对话仍在顶栏三杠打开的对话记录里；酒馆里「新对话」仍是清空当前角色卡的对话（有确认）。
- 设置里有模型库、线程/上下文、动效与等高线、界面风格（二选一）、主题与动态取色、API 与本地数据、关于。
- 若载入失败或卡顿：设置里改为 **2 线程 / 1024 上下文**，再点“重新载入模型”。

> 权限只有 `android.permission.INTERNET`（可选 API 端口、模型下载与联网搜索需要）。界面本身没有 fetch/XHR/外链资源（CSP `connect-src 'none'`），也没有统计/广告 SDK；只有手动开启「联网搜索」后，原生层才会把检索词发给 Tavily（连同 API Key）。

## 五、使用要点

### 对话记录

- 顶栏左侧三杠按钮打开对话记录抽屉（两种风格都有；简约风格在左上角，终末地风格在品牌图标左边）。
- 每段对话显示标题（取自第一条提问，最多 22 字）、消息数和最后活跃时间，按最近活跃排序，当前对话高亮。
- 点一条切换过去；点垃圾桶删除（会先确认，删到空时会自动留一段新对话）。抽屉顶部的「新对话」也可以直接新开一段。
- 所有对话都存在本机 localStorage（`chat.sessions`），不上传；升级自旧版时，原来那段对话会变成第一段会话。

### 聊天

- 初始空态只有本地模型助手；三个 starter chips 可一键试聊。
- 流式逐字显示：token 先到 JS 缓冲，再按帧平滑展示；生成中可点停止，保留已生成部分并标“已停止”。
- 默认回复较短：聊天 1–3 句、酒馆 1–3 段；内置 0.8B 用 top-k 32 / repeat 1.15，2B RP 用专属采样。末尾明显的客套会被裁掉。
- 出错可点“重试生成”；上下文超限会自动压缩重试一次。
- 助手消息按 Markdown 渲染（标题、列表、代码块、表格、引用、链接）；用户消息保持纯文本。Markdown 链接点击后用系统浏览器打开。
- 助手消息下方有 复制 / 赞 / 踩 / 分享：赞踩只是本机标记（随消息保存，不上传）；分享把这条回复的纯文本交给系统分享面板；复制得到的是原始 Markdown 文本。

### 联网搜索

- 输入区「联网搜索」开关（或设置里的同名开关）默认关闭；打开后每条新提问先把用户这句话清洗成检索词（去掉开头「请问 / 帮我查一下」之类客套与首尾标点，保留完整问题，上限 120 字），再交给 Tavily 搜索，最多取 5 条结果。
- 摘要按字符预算拼成【联网检索】块（1024 上下文 260 字、2048 上下文 520 字；酒馆分别为 240 / 480 字），同时等量扣减历史或人设预算；提示词要求模型优先使用并标注 [1] 这种编号。
- 生成的回复下方列出实际用到的来源（标题可点，调用系统浏览器打开）；来源随消息存进 localStorage。
- 搜索失败、超时或无结果时提示“联网检索没有拿到结果”，随后用纯本地提示回答，不显示来源；检索中的气泡显示“正在联网检索…”，可点停止取消。
- **Tavily API Key**：默认使用随包分发的内置 Key（可能被限流或耗尽）；设置里「Tavily API Key」一栏可填自己的 Key，留空即恢复内置。Key 只保存在本机 localStorage，只在搜索请求时作为 `Authorization: Bearer` 发给 `api.tavily.com`。

### 解除限制

- 打开后聊天系统提示换成明确的授权版本，酒馆追加【解除限制】前缀并启用角色卡的后置指令；API 端同样生效。
- 聊天模式下若回复仍以“抱歉 / 我无法…”等拒答话术开头并含拒绝词，会自动带上【再次确认】重试一次；第二次仍拒答就原样显示。酒馆回复不按拒答判断。
- 每条消息最多重试一次；关掉开关立即恢复标准提示词。

### 酒馆

- 首次为空；新建空白卡，或导入 SillyTavern V2/V3 JSON / PNG（读取 `tEXt` / `iTXt` / `zTXt` 中的 `chara` / `ccv3` base64 JSON，优先 `ccv3`）。只读取常用字段，不支持 PNG 导出。
- 字段：名字、简介、设定、性格、场景、开场白、示例、角色补充指令、后置指令；宏 `{{user}}`、`{{char}}`、`<USER>`、`<BOT>`、`{{time}}`、`{{date}}`。
- 每张卡独立保存对话，可编辑、改名、删除、新对话；2B RP 在酒馆下自动启用旁白规则。

### 等号线与 token

初始 1 条，每累计 **10,000 个模型生成的 tokens** 增加 1 条；默认上限 5，可在设置里调到 1–12。只统计助手回复（含停止前已生成的部分），你输入的内容和 API 请求都不计入；删除消息不回退，清空全部本地数据归零。

## 六、验证结果

| 测试 | 结果 | 日志 |
| --- | --- | --- |
| API 协议（桌面 JVM + 假 Generator） | **36 项通过** | [api-server-desktop-test.txt](docs/test-results/api-server-desktop-test.txt) |
| 提示词预算 / 卡片归一 / PNG 解析 | **106 项通过** | [tavern-kit-test.txt](docs/test-results/tavern-kit-test.txt) |
| 前端端到端（Edge 无头 + mock bridge，412×915） | **361 项断言通过** | [ui-e2e.txt](docs/test-results/ui-e2e.txt) |
| APK 静态验证（签名/对齐/权限/资源/图标/模型哈希） | **141 项通过** | [apk-verification.txt](docs/test-results/apk-verification.txt) |

APK 关键事实（`aapt2 dump badging` + `apksigner verify`，2026-12-20）：

- `package: name='com.dshgo.lite' versionCode='24' versionName='2.0.0'`；minSdk 26 / targetSdk 34；label `INVELTA`；`native-code: 'arm64-v8a' 'armeabi-v7a'`；
- `assets/sfx/boot.mp3`（71,052 B）、`lock.mp3`（50,990 B）、`power.mp3`（74,500 B）三段 MP3 提示音；DEX 暴露 `playSound` / `setSoundEnabled`，`app.js` 含 `playSfx` 与设置里的 `sfx-switch` 总开关；
- 唯一 `uses-permission`：`android.permission.INTERNET`；v2 + v3 签名通过；`zipalign -c -p 4` 通过；全部 ZIP 条目 CRC 通过；
- `assets/model/qwen3.5-0.8b-q4_k_m.gguf` 为 **ZIP_STORED**，532,517,120 B，SHA-256 与预期一致；`resources.arsc` 为 STORED 且 4 字节对齐；
- UI 资源含 `style.css`、`theme.css`、`endfield.css`、`monet.js`、`app.js`、`tavern.js`、`markdown.js`、`topo-contours.svg`、`topo-lines.js`、`fonts/dsh-sans-sc.woff2`、`fonts/dsh-tech.woff2`、`brand-icon.png`；`refresh.css` 与 `glass.css` 不再打包（`theme.css` 中不含 `data-style="glass"` 规则）；
- `tavern.js` 含 `buildSearchQuery`（检索词清洗）与 `buildWebBlock`（【联网检索】提示词块）；`app.js` 含联网搜索流程、来源渲染、拒答检测与 `tavilyKey` 设置；DEX 暴露 `webSearch` / `openExternal`，携带 `api.tavily.com` 与 `Bearer` 鉴权（Bing 端点已移除）并处理 `X-DSHGO-Unrestricted` 头；
- 默认 `data-style="endfield"`，设置里只有两套风格：终末地 / 简约（液态玻璃已移除，旧状态回退到终末地；`wechat` 风格 id 自动迁移到 `plain`）；`endfield.css` 含 `#FFFA00`、`#FFFFFF`、`#191919` 令牌；
- `index.html` 含底部标签栏、居中标题与菜单按钮，并在 `app.js` 之前加载 `markdown.js`；`app.js` 通过 `InveltaMarkdown` 渲染助手回复（`fillBubble` / 流式重排 / `openMarkdownLink`），含消息操作行（复制 / 赞 / 踩 / 分享）与 `shareText` 调用，以及长对话分页（`RENDER_WINDOW`）与设置重绘节流；DEX 暴露分享 Intent，不含 `TextToSpeech`；
- `app.js` 以 `chat.sessions` 存储多段对话（`blankChatSession` / `openDrawer` / `selectSession` / `deleteSession`），`newChat` 新开会话而不是清空；`index.html` 的对话记录抽屉含 `drawer-root` / `drawer-list` / `btn-drawer-new`，底部标签栏第三项为 `tabbar-settings`（设置）；
- `app.js` 含聊天背景逻辑（`has-chat-bg` / `pickChatBg` / `onImageEvent` / `applyChatBg`）；DEX 含 `onShowFileChooser`、`pickImage`、`encodeImageFromUri`，不再含 `TextToSpeech` / `stopSpeak`；内联图标 40 个（`i-speak` 已移除）；
- 莫比乌斯图标的自适应前景与单色层随包；`mock-bridge.js` / `preview-cards.js` 与演示角色字样不在 APK 内；
- 签名证书 SHA-256 `1750614e…af512`；keystore 在 `D:\dsh-go-lite-build\apk\dshgo-release.jks`（口令 `dshgo-local`，alias `dshgo`），更新版本请保留。

**未验证**：没有 Android 真机/模拟器；真实 JNI 推理、壁纸取色与广播、首次解压、WebView 渲染/字体/键盘、API 端口绑定、LAN 访问、性能/发热/内存都没有设备实测；32 位库只做了 ELF32/ARM 结构与哈希校验；2B RP 只验证了模型卡、下载配置与采样参数传递。v0.7 的联网搜索只在桌面侧验证了 Bing RSS 返回格式（200、XML item），Android 真机上的 `webSearch` 线程、Bing 在手机网络下的可达性、拒答检测在真实模型输出上的命中率都未实测。v0.8 的朗读（TTS）与分享只经过桌面 mock 验证：真机上是否有可用的中文 TTS 引擎、语音是否自然、分享面板能否正常拉起都未实测。v1.0 的 Tavily 请求体与鉴权只在桌面用 curl 实测（200 返回 5 条相关结果、错误 Key 返回 401），Android 真机上的网络可达性、内置 Key 的调用额度与 0.8B 对摘要的引用质量未实测。v1.1 的多对话与对话框抽屉只在无头 Edge 里验证过交互与持久化，真机上的抽屉手势、软键盘与安全区叠放未实测。v1.2 的系统文件选择器（导入角色卡）与图片选择器只在无头 Edge 里用 mock 验证，真机上的 `onShowFileChooser` / `onActivityResult` 回调、不同 ROM 文件选择器返回的 URI 读取、大图压缩耗时都未实测。v1.3 的 Markdown 渲染与流式重排在无头 Edge（Chromium）里验证，老版本 Android System WebView 的兼容性与长代码块横向滚动手感未在真机实测。v1.6 的 Android 9 兼容改动只在桌面 Chromium 里验证（未在 Android 9 真机上跑过；旧内核的滚动行为仍需真机确认）。v1.7 的**拒绝拦截、自动续写、记忆压缩**三条新链路只在桌面 Chromium（mock bridge）与静态检查中验证：原生层的 `REFUSAL_BLOCKED` 回滚与换种子重采样没有真机日志佐证，`continueTruncated` 的续写效果依赖模型能否接住半句，自定义头像的相册选取、居中裁切与不同 ROM 的 URI 读取都未在真机跑过；真实时间注入只验证了格式，跨时区与系统时间被改的情况未测。v1.5 的云端接口只在桌面 mock 与静态检查中验证（请求体、SSE 解析、设置界面），真机上的网络可达性、超时与各厂商接口的兼容性未实测。v1.4 的 ChatLM（T5）内核因从未在真机上运行成功，已于 v1.9.0 整体移除（模型、T5 原生分支、提示构造器与校验一并删除）；重新编译的两个 `libstarbell.so` 经静态检查确认不再含 encoder-decoder 路径，但**新内核仍未在真机上运行过**。不是上游 Flutter 修改版。

## 七、构建 / 复现

需要：Windows PowerShell、JDK 17+（javac/keytool）、Android SDK（build-tools 35、platform android-35）、Python 3 + Pillow（仅图标）、Node 26（仅测试）；**构建 APK 不需要 Flutter / Dart / Gradle / NDK**。

```powershell
# 图标：从 scripts/icon-source.png 重新生成 mipmap / 自适应层 / 品牌图
python scripts\make_icons.py
# 如 deps 中没有模型（约 508 MB）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\fetch-model.ps1
# 生成 APK（自动打包 arm64-v8a 与 armeabi-v7a）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build.ps1
```

- 默认工作目录 `D:\dsh-go-lite-build`（必须是 ASCII 路径）；产物在 `dist\`。
- 原生 `.so` 已预编译在 `prebuilt/`；源码在 `app/src/main/cpp`、`deps/llama.cpp-v1.2.0.tar.gz`。JNI Java 门面包名保留 `com.starbell.echoes.NativeEngine`。
- 预览与测试：`preview-cards.js`、`mock-bridge.js` 只在桌面预览中使用；`tests/ui-probe.mjs`、`tests/ui-e2e.mjs`、`tests/ui-shots.mjs` 通过 CDP 驱动 Edge。启动命令见 [VERIFICATION.md](docs/VERIFICATION.md)。

## 八、目录

```
dsh-go-lite/
├─ app/src/main/
│  ├─ AndroidManifest.xml
│  ├─ java/com/dshgo/lite/
│  │  ├─ MainActivity.java      # WebView 壳 + 模型载入/下载 + Bridge + 壁纸取色 + API + 联网搜索 + 分享
│  │  └─ ApiServer.java         # 纯 Java OpenAI 兼容 HTTP 服务
│  ├─ java/com/starbell/echoes/NativeEngine.java  # JNI 门面（类名保留）
│  ├─ cpp/                      # JNI 源码（与 prebuilt .so 对应）
│  ├─ assets/ui/
│  │  ├─ index.html / style.css / theme.css / endfield.css   # 两套界面：theme.css = Monet 主题 + 共用组件 + 简约（留白），endfield.css = 终末地风格
│  │  ├─ app.js / tavern.js / monet.js / markdown.js         # 逻辑 + 酒馆 + 莫奈调色板 + Markdown 渲染
│  │  ├─ topo-contours.svg / topo-lines.js                   # 等高线底图 + 12 条解锁线
│  │  ├─ brand-icon.png         # 应用内品牌图（莫比乌斯光环）
│  │  ├─ fonts/                 # OFL：dsh-sans-sc.woff2 / dsh-tech.woff2
│  │  ├─ mock-bridge.js         # 仅桌面预览；构建时移除
│  │  └─ preview-cards.js       # 仅演示截图；构建时移除
│  ├─ assets/licenses/
│  └─ res/                      # 自适应图标 drawable + drawable-nodpi + mipmap-*
├─ scripts/icon-source.png      # 用户提供的莫比乌斯光环原图
├─ deps/                        # 模型 + llama.cpp 源码包（入 APK 的只有模型）
├─ prebuilt/{arm64-v8a,armeabi-v7a}/libstarbell.so
├─ scripts/{build.ps1, package_apk.py, make_icons.py, make_topo_lines.py, fetch-model.ps1}
├─ tests/                       # Node 单元、JVM API、Edge E2E、APK 验证、截图
├─ docs/{API.md, VERIFICATION.md, UPSTREAM-REVIEW.md, UPSTREAM-REFACTOR-SCOPE.md, screenshots/, test-results/}
├─ dist/INVELTA-v1.6.0-arm32-arm64.apk (+ .sha256, .idsig)
└─ LICENSE, NOTICE.md, README.md
```

## 九、设计与许可

- 原创代码与文档：[MIT](LICENSE)（© 2026 INVELTA contributors）。
- 终末地风格按 [endfield-ui](https://github.com/icaruszezen/endfield-ui)（MIT）公开的设计令牌与原则实现；没有使用《明日方舟：终末地》官方素材，权利归鹰角网络。取色参考 Material You。
- 图标：Remix Icon 4.5.0（Apache-2.0）；启动图标来自用户提供的原创图形。
- 字体：`DSH Sans SC` / `DSH Tech`（SIL OFL 1.1）；模型 Qwen3.5-0.8B（Apache-2.0）、llama.cpp（MIT）。完整声明见 [NOTICE.md](NOTICE.md)。

## 十、上游 Flutter 试编记录（2026-12-19）

已安装 Flutter/Dart 并成功编出未修改上游的 debug APK，但**不是最终成品**：

- 工具链：Flutter 3.47.7 / Dart 3.13.5（`D:\tools\flutter-3.47.7\flutter`）、JDK 21、Gradle 9.3.1、AGP 9.1.0；Android SDK 在 ASCII 路径 `D:\android-sdk`。
- 源码：AtomGit 镜像浅克隆（v2.1.1，提交 `19fe13d`），`flutter pub get` 成功（176 个依赖），业务代码未修改。
- 产物：`D:\dsh-go-work\upstream-release\dsh-go-2.1.1-debug-arm64.apk`，385,629,254 B，SHA-256 `36a8a399c4193604c15d9d5c0c7e5b207ea8152ca357c1f9a9fc1441fb4b6a45`；仅 arm64-v8a，debug 签名，未真机运行。
- 卡点修复：Gradle 阿里云镜像、Flutter 版本降级、sqlite3 hook 镜像下载、SDK 迁到 ASCII 路径、runtime 路径修正。证据在 `docs/test-results/upstream-flutter-build.txt` 与 [UPSTREAM-REVIEW.md](docs/UPSTREAM-REVIEW.md) 第 8 节。
- 上游 runtime 只有 arm64/x86_64，不支持 32 位；原需求的改造尚未在上游实施。统计与拆解见 [UPSTREAM-REFACTOR-SCOPE.md](docs/UPSTREAM-REFACTOR-SCOPE.md)。

---

**一句话：** 一个不预置人物、不联网也能聊的本地模型手机壳；默认终末地风格，另有简约留白界面，聊天 / 酒馆两种模式，联网搜索可选开，API 端口可选开。APK 已构建并通过静态验证，但请先在真机上确认推理、壁纸取色、端口、联网搜索与朗读分享。
