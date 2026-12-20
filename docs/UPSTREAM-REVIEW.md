# 上游 dsh-go 调研与“精简版”取舍

本文记录为什么这版 **DSH Go Lite** 是独立实现而不是直接改上游 Flutter 仓库，以及“本地人物”“解除限制”等词在上游的实际含义。

## 1. 上游是什么

调研对象：[ccch1mneyyy/dsh-Go](https://github.com/ccch1mneyyy/dsh-Go)（默认分支 `main`，AGPL-3.0）。它是一个体量很大的 Flutter 应用，不是小型 Go 服务：

- 仓库工作树约 500 MB，`git` 数据约 1.2 GB，约 1.25 万个 blob；
- 主要技术栈为 **Flutter / Dart + Kotlin + JavaScript（Node 运行时）**；
- `app/pubspec.yaml` 要求 Dart SDK `^3.13.4`，依赖大量 Flutter 插件、本地 Dart 包与 Android 原生组件；
- “本地引擎”是 **DSH / Node / PRoot 的编程 agent 运行时**，不是 llama.cpp。

### 三个关键事实

1. **上游没有本地 Qwen 推理。** 全仓树里与 Qwen 有关的只是一个 agent 图标（`app/assets/agents/qwen.png`）；没有 GGUF、llama.cpp、JNI 推理桥或本地模型下载器。
2. **上游酒馆调用外部模型。** 酒馆核心在 `packages/dsh_tavern`（约 603 个文件、11 MB 的 Dart 包），是 SillyTavern 兼容引擎；它通过外部 OpenAI 兼容渠道 / DeepSeek API 调模型，不依赖“本地引擎”。它支持角色卡、世界书、预设、正则、分支、群聊、Live2D、HTML 前端卡等大量功能。
3. **上游的“解除限制”指 Android 手机操控权限解锁，不是内容审查开关。** 见 `app/lib/ui/phone/phone_unlock_page.dart`（设置 › 手机操控 › 解除限制）：它涉及 `systemPages / secretFields / ownApp` 三条硬规则，默认全关，需要风险确认页和 1.5 s 长按。它属于手机自动化功能，与聊天提示词无关。

上游还有手机操控、宠物、Agent Hive、Whale Island、Companion Room、分享、多语言等一批与本任务无关或需要删掉的功能。

## 2. 为什么先做了独立重写（以及后续 Flutter 试编）

- 上游本身不满足“Qwen 本地模型”：即使把 Flutter 编译出来，也还需要另加一整套本地推理引擎。
- 最初本机没有 Flutter / Dart，上游要求的 SDK、插件、Node / Android 原生依赖体量很大；在当时的条件下先做了一个满足产品目标、可安装的精简版。
- 上游的“解除限制”含义与用户这里想要的内容限制开关不同，直接保留它没有意义；手机操控整套功能也正是要删的部分。
- **后续已按要求补上工具链**：已安装 Flutter 3.50.3 / Dart 3.14.3、拉取上游源码并 `flutter pub get` 成功，正在实际试编上游 Android（见第 8 节）。同时补齐了 32 位 ABI。

当前可安装交付仍是 **DSH Go Lite**：保留产品目标，用轻量 WebView UI + 已在本机验证过的 Qwen llama.cpp JNI 重新实现。它**不是**上游 Flutter 的移植或分支，也没有复制上游 Dart 源码。

## 3. 需求对照

| 需求 | 本版做法 |
| --- | --- |
| 保留本地 Qwen 模型 | 内置 **Qwen3.5-0.8B Q4_K_M**（532,517,120 B，SHA-256 `bd2587…dc517`），llama.cpp CPU 推理，离线运行 |
| 保留 API 兼容端口 | 应用内可开关的 **OpenAI Chat Completions 兼容 HTTP 端口**：`/v1/chat/completions`（流式/非流式）、`/v1/models`、`/health`；默认仅 `127.0.0.1:8787`，见 [API.md](API.md) |
| 模式只留聊天、酒馆 | 顶栏/底栏只有两个模式；没有 Agent、终端、手机操控、宠物、分享等 |
| “把本地人物都删了” | APK **不内置任何角色卡/酒馆人物**；酒馆初始为空，自己新建或导入。聊天模式只面对本地 Qwen 助手，不附带剧情人物。截图里的“晚潮 / 陈放”只属于桌面预览夹具，不打包进 APK |
| 保留“解除限制”选项 | 做成显眼的 **提示词约束开关**（聊天输入栏上方 + 设置里）。“开”时去掉本应用附加的默认限制/说教模板，让酒馆 `post_history_instructions` 生效；它不改变模型权重，也不解锁手机操控权限 |
| QQ / 微信或液态玻璃风 | 两套完整主题：**简约 · QQ / 微信风** 与 **液态玻璃**（v0.4 替代原终末地 HUD；参考 Apple Liquid Glass 浮层/胶囊/高光原则） |
| 界面风格切换 | 右上角风格图标一键切换，设置里也有带缩略图的选项；立即生效、持久化保存，并同步 Android 状态栏/导航栏色 |

## 4. 酒馆保留了什么、没保留什么

**保留（自己实现的精简版）：**

- 空状态起步：零预置角色卡；
- 新建 / 编辑 / 删除角色卡；
- SillyTavern 常用字段：`name / description / personality / scenario / first_mes / mes_example / system_prompt / post_history_instructions`（以及 `tagline` 展示）；
- 导入 SillyTavern JSON 与 PNG 角色卡（解析 PNG 的 `tEXt / iTXt / zTXt` 中 `chara` / `ccv3` 的 base64 JSON，优先 `ccv3`）；
- `{{user}}` / `{{char}}` / `<USER>` / `<BOT>` / `{{time}}` / `{{date}}` 宏；`<START>` 在对话示例中的清理；
- 每张卡独立会话、开场白、新对话、重置；
- 宽松的提示词预算：2048 或 1024 上下文下，按角色卡字段与历史长度裁剪，优先保留核心角色设定；上下文超限自动压缩重试一次；
- “解除限制”开启时才加入 `post_history_instructions`，并追加解除限制前缀。

**没有保留（上游的复杂酒馆能力，本版未移植）：**

- World Info / Lorebook 世界书、作者注释、深度提示、正则、停止串、预设、采样预设集；
- 多角色群聊、分支树、消息编辑/滑动重生成、摘要与长期记忆；
- Live2D、背景图、HTML/JS 前端卡、CSS 主题、卡内脚本；
- 外部模型渠道、渠道切换、多模型供应商；
- 导入只读常用字段，SillyTavern 的扩展字段不会全部保留；不做 PNG 卡导出。

这些删减都是为了把应用收在一个离线聊天 + 角色对话的范围内。

## 5. 关于“解除限制”的明确说明

上游 dsh-go 的“解除限制”是手机操控权限解锁（无障碍 / 系统页面等），不是内容开关。本版没有手机操控功能，所以无法、也没有保留那个页面。

本版的“解除限制”是：

- 一个**只影响提示词**的开关：
  - 聊天模式：把系统提示从标准的“本地 Qwen 助手”切换到更直接的指令，取消应用层的泛泛拒绝/说教模板；
  - 酒馆模式：加入解除限制前缀，并让角色卡的 `post_history_instructions` 生效；
  - API：开启时在系统提示前追加相同性质的解除限制前缀（在 UI 切换开关时，运行中的端口会自动重启以应用新值）。
- 它**不会**改模型权重、训练数据或模型固有限制，也不能保证任何内容一定能生成；请不要把它当成安全绕过或多模态能力。
- 它不涉及手机解锁、无障碍、自动化或权限绕过。

如果你想要的是上游那个“手机操控解除限制”，那属于另一组被删掉的功能；本版没有包含。

## 6. 终末地风的参考来源

参考了两处，而不是照搬官方素材：

1. [endfield-ui 设计规范（非官方）](https://icaruszezen.github.io/endfield-ui/design/)：核心是“工业编辑风”——中性烟黑/纸白主体、一种信号色、直角与少量有语义的切角、圆只给“人/仪表”、英文微标签与中文正文分工、纹理克制。初版“荧光绿 + 到处都是切角”的倾向据此改掉了：
   - 信号色改为警戒黄 `#f2f013`（对齐终末地主题的 hazard yellow）；背景改为炭黑/橄榄灰中性阶；
   - 正文气泡、卡片、弹窗改为直角/发丝线，不再切角；切角只留给主行动按钮（发送、主要按钮）、模式导航与品牌标记；
   - 角色头像改为圆形（“人”），Qwen 助手仍是方形模块；
   - 保留少量结构元素：网格底、等宽英文标签、细边与左缘强调条。
2. 本机已安装的 **dsh-endfield-theme v1.7.3**（DeepSeek Harness 客户端主题插件，MIT）：参考其炭黑 + 警戒黄配色与字体资源。内嵌的 `Endfield Sans SC`（Noto Sans SC 子集）和 `Endfield Tech`（Saira）来自该插件的 `OFL` 字体文件，按 SIL OFL 1.1 使用，许可文本在 `app/src/main/assets/licenses/`。

没有使用官方截图、立绘、Logo 或音乐；本应用是非官方、非商业的原型实现，与鹰角网络无关。微信 / QQ 风是通用聊天布局（浅灰底、白/绿气泡、底部双 Tab），不含腾讯素材或商标图形。

## 7. 上游文档 / 代码查阅记录

阅读过的上游材料（为了解产品语义，没有复制代码）：

- `docs/architecture.md`、`docs/design/{roleplay, theme-packs, bridge-contract, polish-guide}.md`
- `docs/guide/zh/{13-tavern, 02-models, 09-appearance, 10-settings, 01-chat}.md`
- `app/pubspec.yaml`
- `app/lib/ui/phone/phone_unlock_page.dart`
- `packages/dsh_tavern/**` 若干核心文件与 README
- 仓库根目录文件树与 pubspec / 平台配置

未把上游 Dart 文件纳入本仓库；本仓库 `app/` 下为原创 HTML/CSS/JS 与本会话先前构建的 JNI 推理壳。

## 8. 后续：已安装 Flutter/Dart 并实际试编上游（2026-12-19）

在用户指出“安装 Flutter/Dart 不就好了”“不应只做 64 位”之后，进行了以下实际工作：

### 8.1 Flutter / Dart 工具链

- 下载并解压 **Flutter 3.50.3 stable**（官方 Windows SDK 压缩包 1,872,481,611 字节，Tencent 镜像；解压到 `D:\tools\flutter`）；内置 **Dart 3.14.3**。`flutter --no-version-check --version` 与 `flutter doctor -v` 已运行。
- Flutter SDK 自带 mingit（`bin\mingit\cmd\git.exe`）。`flutter --version` 默认会执行 `git fetch --tags` 卡在 GitHub，使用 `--no-version-check` 绕过版本检查（实际构建也用此参数）。
- 环境变量：`PUB_HOSTED_URL=https://pub.flutter-io.cn`、`FLUTTER_STORAGE_BASE_URL=https://storage.flutter-io.cn`、`PUB_CACHE=D:\pub-cache`、`GRADLE_USER_HOME=D:\gradle-home`。
- Android SDK 另装 `platforms;android-36`、`build-tools;36.0.0`（Flutter 3.50 需要 SDK 36）；`flutter doctor` 仍提示 Emulator/Chrome/VS 缺失，但不影响 Android 命令行构建。

### 8.2 拉取源码与依赖

- GitHub codeload 直连只有 ~15 KB/s；`gh-proxy.com` ~125 KB/s；**AtomGit 镜像** `https://atomgit.com/ccch1mneyyy/dsh-Go.git` 浅克隆成功（约 505 MB、12,528 文件）。
- 镜像提交 `19fe13d`（2026-12-19 01:46 +0800），`app/pubspec.yaml` version `2.1.1+1`（GitHub release 已发 v2.1.2；镜像落后一个补丁版本）。`sdk: ^3.13.4` 由 Dart 3.14.3 满足。
- 在 `app/` 运行 `flutter --no-version-check pub get`：**成功**（Changed 176 dependencies；24 个包有新版本但受约束）。

### 8.3 上游 Android 构建前置

- Gradle wrapper 指定 `gradle-9.3.1-all.zip`（Tencent 镜像）；但 wrapper 的下载 UA 收到的是反爬 JS（986 字节），不是 zip。改 `gradle-wrapper.properties` 到 Huawei 镜像的 `gradle-9.3.1-bin.zip`（137,037,885 字节）；预下载后 wrapper 解压成功（`D:\gradle-home\wrapper\dists\gradle-9.3.1-bin\...`）。构建用 `GRADLE_USER_HOME=D:\gradle-home`。
- 上游 Android 运行时由 `runtime/build-runtime.sh arm64-v8a` 在 **Linux x86_64** 上构建（Ubuntu 24.04 base + Node 24.22.3 + DSH 0.3.0-rc.2 + pnpm + proot 等，r17）。本机没有 WSL/Linux，且构建脚本依赖 bash/Linux 工具。
- 为继续验证 Flutter Android 编译，改用官方 **v2.1.2 APK**（从 `dl.chimneys.ai` 分片并行下载；291,138,237 B；SHA-256 `34af068cfd002d331047fbce7b9b8ff5cb54a04a39e80580a40e750edc9d54e4`，与 `update.json` 一致）还原 runtime 到上游工程：
  - `runtime/out/arm64-v8a/assets/runtime/rootfs-arm64-v8a.tar.xz`（201,202,480 B）、`manifest.json`、`licenses/`；
  - `runtime/out/arm64-v8a/jniLibs/arm64-v8a/{libproot.so,libproot-loader.so,libtalloc.so,libandroid-shmem.so}`；
  - `runtime/out-tawcroot/jniLibs/arm64-v8a/libtawcroot.so`。
  - 这是**复用官方 runtime 资产**，不是从源码重建 runtime；manifest 的 runtimeVersion 为 `r17-dsh0.3.0-rc.2-node24.22.3-ubuntu24.04.5-72739893f2a6`，与 build-runtime.sh 的 pin（r17 / DSH 0.3.0-rc.2 / Node 24.22.3）一致。
- 因没有直接走 `tooling/build-apk.sh`（它需要 Linux Python/bash 预检），改为直接 `cd app && flutter --no-version-check build apk --debug --flavor arm64 --target-platform android-arm64` 验证编译。

### 8.4 构建结果：成功（Flutter 3.47.7，未修改上游业务代码）

**最终在 2026-12-19 23:00 构建成功。** 从失败到成功的关键路径：

1. **3.50.3 的尝试（已弃用）**：首次构建卡在 Flutter 自带 Gradle 插件工程对官方 `repo.maven.apache.org` / `plugins.gradle.org` 的慢速下载；新增 `D:\gradle-home\init.d\aliyun-mirrors.gradle` 把其仓库也改写到阿里云（第一版 `repo.url.toURI()` 报错，改成 `new URI(m)` 后生效；Gradle 缓存 362→823 MB）。随后配置失败（8m29s）：**AGP 9.1.0 < Flutter 3.50.3 要求的最低 9.1.1**。用 `--android-skip-build-dependency-validation` 绕过后续跑，自动装了 NDK 28.2、CMake 3.22.1 并编出部分 `.class`，但长时间停在 25% 无进展，因此放弃并切换到上游指定的 Flutter 3.47.7。
2. **3.47.7 工具链**：Tencent 镜像 zip 1,934,624,561 B → `D:\tools\flutter-3.47.7\flutter`。`flutter --version` 的 `git fetch --tags` 会卡住，杀掉该 git 子进程后正常显示 **Flutter 3.47.7 / Dart 3.13.5**。恢复被 3.50.3 改写的 `app/pubspec.lock` 等文件，`local.properties` 指向 3.47.7，`flutter clean`，`flutter pub get`（Changed 176 dependencies）。
3. **sqlite3 native-assets hook**：`sqlite3` 3.9.3 的 hook 要下载 `https://github.com/simolus3/sqlite3.dart/releases/download/sqlite3-3.9.3/libsqlite3.arm64.android.so`，直连超时。用 `gh-proxy.com` 下载（1,887,416 B），按包内 `asset_hashes.dart` 核对 SHA-256 `e4355d77ffdf11117f63fdb1fcec266d93218ea5d9b85ede9d50be8c39cdaff2`，放到 `app/.dart_tool/hooks_runner/shared/sqlite3/build/download-e4355d77/libsqlite3.so`（清掉 0 字节 `.tmp`）。
4. **jni 的 C++ 构建失败**：`ninja: error: FindFirstFileExA(c:/users/房子瑞/appdata/local/android/sdk/ndk/28.2.13676358/toolchains/llvm/prebuilt/windows-x86_64/lib/clang/19/include)`。根因是 SDK 路径含中文。用 robocopy 把 Android SDK 复制到 **`D:\android-sdk`**，`local.properties` 的 `sdk.dir=D:\android-sdk`，`ANDROID_HOME/ANDROID_SDK_ROOT=D:\android-sdk`，删除 `app/android/.gradle` 与 `jni-1.3.0/android/.cxx`。
5. **第一次成功**（587.7s）：生成 `app-arm64-debug.apk` 385,629,329 B，但发现 runtime 资产路径错误为 `assets/assets/runtime/...`（还原时多了一层 `assets/`）；把 `runtime/out/arm64-v8a/assets/assets/runtime` 移到 `runtime/out/arm64-v8a/assets/runtime`（与官方 APK 的 `assets/runtime/` 布局一致），删除 `app/build` 后重建。
6. **最终成功**（418.1s）：`flutter --no-version-check build apk --debug --flavor arm64 --target-platform android-arm64` → `√ Built build\app\outputs\flutter-apk\app-arm64-debug.apk`。

**最终产物（仅构建验证，未改动上游业务代码）：**

| 项 | 值 |
| --- | --- |
| 路径 | `D:\dsh-go-work\upstream-release\dsh-go-2.1.1-debug-arm64.apk`（副本；原件在 upstream-atomgit 的 `app/build/app/outputs/flutter-apk/`） |
| 大小 / SHA-256 | **385,629,254 B** / `36a8a399c4193604c15d9d5c0c7e5b207ea8152ca357c1f9a9fc1441fb4b6a45` |
| 包 | `io.github.ccch1mneyyy.dsh_app`，versionCode 12192254，versionName 2.1.1 |
| SDK / ABI | minSdk 26 / targetSdk 28 / compileSdk 36；**仅 arm64-v8a** |
| 签名 | Android Debug 证书（debug 构建）；`zipalign -c -p 4` 通过；v2 校验通过 |
| 运行时 | `assets/runtime/rootfs-arm64-v8a.tar.xz` 201,202,480 B、`manifest.json` 13,004 B、licenses；`libproot` 等与 `libtawcroot.so` 均在；`assets/assets/runtime` 为 0 条 |
| 验证方式 | `aapt2 dump badging`、`apksigner verify`、`zipalign -c`、ZIP 内容核对；**没有真机安装运行** |

**证据文件**：`docs/test-results/upstream-flutter-build.txt` 与 `docs/test-results/upstream-flutter-build.log`。

### 8.5 仍未完成 / 限制

- 这个 debug APK 是**未修改的上游 v2.1.1**：仍带所有上游功能、没有本地 Qwen、没有本项目 API 端口/双主题/无预置人物/解除限制；它只是“上游能用 Flutter 3.47.7 编出包”的证明，**不是用户要求的最终成品**。
- 上游 runtime 只有 `arm64-v8a` / `x86_64`，没有 `armeabi-v7a`；32 位支持只在 **DSH Go Lite v0.4.0 通用 APK** 中。
- runtime 是从官方 v2.1.2 APK 还原，不是从源码重建；本机没有 WSL/Linux。debug 包未安装过；真机运行、运行时解压与本地引擎都未验证。
- 原需求的 Flutter 版改造（裁剪上游大量路由/状态/页面/原生资源 + 集成 llama.cpp/本地 Qwen + OpenAI 端口 + 双主题 + 无预置人物 + 解除限制）**尚未实施**。它远大于“装工具链 + 编通”的工作量；本轮目标先完成了工具链安装、源码拉取和真实构建验证。若继续，下一步应是先决定改造范围（建议先在 Flutter 工程里做一个只保留聊天/酒馆的精简壳，再接本地引擎与 API），而不是直接在全量上游上删改。
- 上游改造的工作量统计、逐项拆解与剩余方案（方案 A：保留 Lite；方案 B：新 Flutter 精简前端；方案 C：硬分叉上游）见 [UPSTREAM-REFACTOR-SCOPE.md](UPSTREAM-REFACTOR-SCOPE.md)。
- 当前可安装交付仍是 **DSH Go Lite v0.4.0（arm32+arm64 通用 APK）**；上游工具链、源码、runtime 还原、缓存与成功构建环境都保留在 D 盘，可继续使用。
