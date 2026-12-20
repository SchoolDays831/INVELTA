# NOTICE / 第三方与参考项目

INVELTA（原名 DSH Go Lite）的原创代码与文档以 MIT 许可发布（见 [LICENSE](LICENSE)）。以下项目/资源不是本仓库原创，或仅作为设计/产品参考。

## 参考与致谢

- **ccch1mneyyy/dsh-Go**（AGPL-3.0）— 产品需求与功能取舍的来源。本仓库阅读了其文档与界面代码以理解“酒馆”“解除限制”等语义，但**没有复制或链接其 Flutter/Dart 源码**；DSH Go Lite 是独立精简实现，不是上游的移植/分支。上游的“解除限制”是 Android 手机操控解锁，本版不包含该功能。
- **[endfield-ui 设计规范（非官方）](https://icaruszezen.github.io/endfield-ui/design/)**，作者 icaruszezen，MIT — v0.6 的「终末地」界面按该规范的设计令牌与六条原则自行实现：纸白/烟黑底、墨黑字、一处信号黄 `#FFFA00`、直角面板 + 4px 按钮 + 行动切角、零偏移环境阴影、200ms 短过渡。只参考公开的取值与原则，没有复制其组件代码、图解或字体；它与《明日方舟：终末地》官方无关，也没有使用任何官方图像、Logo、立绘、音乐或字体。
- **《明日方舟：终末地》** 的名称与官方素材权利归鹰角网络所有。本应用只在界面风格里使用「终末地」作为风格名，不含官方素材，不代表官方认可或关联。
- **dsh-endfield-theme v1.7.3**（DeepSeek Harness 客户端主题插件，MIT）— 早期界面参考其炭黑 + 警戒黄配色，并取其 OFL 字体资源与等高线底图；v0.6 的「终末地」风格继续使用等高线底图，字体仍以 `DSH Sans SC` / `DSH Tech` 族名引用。本应用不是 DeepSeek Harness 插件，也不依赖 DSH 运行。
- **等高线底图** `app/src/main/assets/ui/topo-contours.svg` — 取自 `dsh-endfield-theme` 的 `client/assets/endfield-contour.svg`（该主题 README 说明：由 `tools/make-contour.mjs` 对一个高度场用 marching squares 脚本生成、无版权问题；主题代码为 MIT）。本应用仅调整描边颜色与透明度；简约风格下随莫奈配色，终末地风格下作为低对比度的测绘底纹。
- **可解锁的里程碑等高线** `app/src/main/assets/ui/topo-lines.js` — 由本仓库的 `scripts/make_topo_lines.py` 生成（12 条闭合山丘等值线，用于每 10,000 个模型生成的 tokens 解锁一条），为原创生成内容，随项目以 MIT 发布。
- **[Apple Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/) / [HIG Materials](https://developer.apple.com/design/human-interface-guidelines/materials)** — v0.5 至 v0.7.0 的液态玻璃界面曾借鉴“浮层玻璃控件与内容层分开、胶囊/同心圆角、高光与景深”的设计原则；**v0.7.1 已移除该风格并删除相关样式**，此处仅作历史记录。**没有使用 Apple 的图片、字体、图标、SDK 或代码**。
- **[Remix Icon](https://remixicon.com/) v4.5.0**（Apache License 2.0）— v0.5 起应用内全部按钮/导航/状态图标使用其内联 SVG（v0.8 起共 41 个 symbol，内嵌于 `index.html`；v0.8 新增的 `i-menu` / `i-like` / `i-dislike` / `i-speak` / `i-share` 取自其 line 变体），许可全文见 `app/src/main/assets/licenses/RemixIcon-LICENSE.txt`。`i-user`（底部标签栏的「我的」）为本项目手写描边图标，不属于 Remix Icon。
- **简约（留白）界面的观感参考** — v0.8 的简约风格参考了用户提供的移动端聊天应用截图所体现的通用设计做法（纯白底、中性灰阶、细线图标、药丸控件、底部标签栏、助手消息无气泡）。**没有使用该应用的任何图片、图标、字体或代码**；图标仍来自 Remix Icon，样式为本项目自行实现。
- **[Tavily](https://tavily.com/) 搜索 API** — v1.0 起联网搜索由原生层调用 `https://api.tavily.com/search`（POST JSON，`Authorization: Bearer`）。仅在用户手动开启「联网搜索」后，检索词与 API Key 才会发给 Tavily；不发送对话历史。内置 Key 随安装包分发，用户可在设置里替换为自己的 Key。Tavily 的服务条款与数据处理规则由 Tavily 制定，本应用不为其背书也不控制其可用性。
- **莫奈动态取色 / Material You 设计思路** — 参考 Android Material You 的“壁纸主色做种子、派生整套明暗色板”思路；本应用的色板由自研 `monet.js`（OKLCH 派生 + WCAG 对比度校准）生成，未复制 Material Color Utilities 代码或 Google 素材。终末地风格固定使用信号黄与纸白/烟黑，不随壁纸取色；取色作用于简约界面（v0.7.1 起液态玻璃风格已移除）。
- **启动图标** — 用户提供的原创「未来感莫比乌斯光环图标」（`scripts/icon-source.png`）经 `scripts/make_icons.py` 生成各密度 mipmap、自适应前景/单色层与应用内品牌图。图形本身未引用第三方素材；代码以 MIT 发布。

## 内嵌字体（SIL Open Font License 1.1）

从本机已安装的 `dsh-endfield-theme` 插件复制，v0.5 起在界面中统一以 `DSH Sans SC` / `DSH Tech` 族名引用（仅重命名字体族与文件，未修改字体文件）；原始字体许可文本保存在 `app/src/main/assets/licenses/`：

| 文件 | 字体 | 许可 |
| --- | --- | --- |
| `app/src/main/assets/ui/fonts/dsh-sans-sc.woff2` | DSH Sans SC（原 Endfield Sans SC：Noto Sans SC 子集，Latin + GB2312 + 中文标点） | SIL OFL 1.1 — `assets/licenses/OFL-EndfieldSansSC.txt` |
| `app/src/main/assets/ui/fonts/dsh-tech.woff2` | DSH Tech（原 Endfield Tech：Saira，Latin/数字/标点，含宽度轴） | SIL OFL 1.1 — `assets/licenses/OFL-EndfieldTech.txt` |

WeChat / QQ 风界面使用系统字体，不分发额外字体。字体文件只作为字体使用，未修改。

## 模型

- **Qwen3.5-0.8B** — 通义千问团队，Apache License 2.0。
- 量化文件 **Qwen3.5-0.8B-Q4_K_M.gguf**（unsloth GGUF 发布；532,517,120 B，SHA-256 `bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517`），许可与来源随附于 `app/src/main/assets/licenses/Qwen3.5-0.8B-LICENSE.txt`。模型权重仅按 Apache-2.0 随应用分发；模型输出不代表任何官方立场。
- 获取脚本：`scripts/fetch-model.ps1`（ModelScope 镜像 `unsloth/Qwen3.5-0.8B-GGUF`）。
- **Qwen3.5-2B-magic-RP Q4_K_M**（下载，不打包进 APK）— [ModelScope · mfyxxxn/Qwen3.5-2B-magic-RP-gguf](https://www.modelscope.cn/models/mfyxxxn/Qwen3.5-2B-magic-RP-gguf)，Apache-2.0；应用内模型库按需下载（1,274,396,416 字节，SHA-256 `d71c31ea44dbf92696cdf16bd91c8eaa9ee73f2eeba2ac250dc4ac6eaa91176d`），下载后校验 SHA-256 再启用。
- **ChatLM-mini-Chinese**（[ModelScope · charent/ChatLM-mini-Chinese](https://www.modelscope.cn/models/charent/ChatLM-mini-Chinese)，Apache-2.0）— v1.4 曾由上游 Safetensors 转换为 F16 GGUF 并内置，但该 T5 encoder-decoder 内核始终无法在真机上使用，**v1.9.0 起不再打包、不再分发**；模型文件、转换脚本与原生 T5 分支均已移除。

## 界面音效

v1.8.0 起随 APK 打包三段短提示音（`assets/sfx/`），由用户在开发过程中提供，用于终末地风格的进入、退出与生成失败提示：

| 文件 | 对应音效 | 时长 | 大小 |
| --- | --- | --- | --- |
| `app/src/main/assets/sfx/boot.mp3` | 开机进入桌面 | 5.85 s | 71,052 B |
| `app/src/main/assets/sfx/lock.mp3` | 锁屏 | 4.18 s | 50,990 B |
| `app/src/main/assets/sfx/power.mp3` | 断开电源（电源适配器） | 6.13 s | 74,500 B |

原始分享文件为 AAC-in-MP4 容器（扩展名是 `.mp3`），已用 ffmpeg / libmp3lame 转成 MPEG-1 Layer III（44.1 kHz、96 kbps），以便 Android `MediaPlayer` 稳定解码；只做容器/编码转换，未改动音频内容。三段音频不属于下方字体、图标、模型或 llama.cpp 的许可范围，也没有引入新的第三方代码。

## 渲染内核（v2.0.0 起）

- **GeckoView 128**（[Mozilla](https://geckoview.dev/)，MPL-2.0）— `org.mozilla.geckoview:geckoview:128.0.20240725162350` 的 AAR：Java 类与 arm64-v8a / armeabi-v7a 两套原生库（libxul.so、libmozglue.so、NSS、编解码库等）随 APK 分发；omni.ja 置于 assets。附带依赖 androidx.annotation / collection / core / lifecycle、Kotlin stdlib（Apache-2.0），均按各自许可分发。GeckoView 的 JS 桥接见 `app/src/main/assets/ui/gecko-bridge.js` 与 `app/src/main/java/com/dshgo/lite/GeckoHost.java`。

## 推理运行时

- **llama.cpp v1.2.0**（MIT）— `app/src/main/assets/licenses/llama.cpp-LICENSE.txt`；源码包在 `deps/llama.cpp-v1.2.0.tar.gz`。本 APK 使用其 **arm64-v8a 与 armeabi-v7a** 两套 JNI 动态库（arm64 由本会话上一阶段的 Starbell 工程构建，armv7 由同一份源码 + NDK r27.3 构建），JNI 源码在 `app/src/main/cpp/`（`starbell_jni.cpp`、`CMakeLists.txt`）。`libstarbell.so` 的 JNI 导出类名保留了 `com.starbell.echoes.NativeEngine`，Android 应用包名是 `com.dshgo.lite`。

## 开发/测试依赖（不打包进 APK）

- **org.json** 测试用 jar：`tests/lib/json-20240303.jar`，来源 [Maven Central](https://repo1.maven.org/maven2/org/json/json/20240303/)；Android 内使用系统自带的 `org.json`，APK 不包含此测试 jar。其许可为公共领域的 JSON License（"Good, not Evil"）。
- Android SDK build-tools / platform、JDK、Node.js、Microsoft Edge、Python/Pillow 仅用于构建与测试，未随 APK 分发。

## APK 内的第三方代码

APK 的 `classes.dex` 包含本仓库原创的 `com.dshgo.lite.MainActivity`、`ApiServer`，以及 `com.starbell.echoes.NativeEngine` 的 Java 声明与 JNI 动态库；其余为 Android 系统 API 调用。没有打包上游 dsh-go 的 Dart 代码、没有打包 `dsh-endfield-theme` 插件代码或官方图片素材。
