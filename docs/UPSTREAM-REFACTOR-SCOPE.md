# 上游原需求改造：范围评估与剩余方案

日期：2026-12-19  
结论：**Flutter 工具链已装好，未修改的上游 v2.1.1 debug APK 已实际构建成功**（见 [UPSTREAM-REVIEW.md](UPSTREAM-REVIEW.md) 第 8 节）。本文件解释为什么没有在本轮直接把上游改造成“只留聊天/酒馆 + 本地 Qwen + API + 无预置人物 + 解除限制 + 双主题”的成品，以及继续做需要哪些工作。

## 1. 已经做到的

- Flutter **3.47.7 / Dart 3.13.5**（及 3.50.3）安装完成，`flutter pub get` 成功；
- 上游 v2.1.1 源码完整（AtomGit 镜像，约 505 MB、12,528 个文件），未修改业务代码；
- 真实执行 `flutter build apk --debug --flavor arm64 --target-platform android-arm64` **成功**，产出未修改上游的 `app-arm64-debug.apk`（385,629,254 B，SHA-256 `36a8a399…6a45`）；
- 解决的真实构建问题：Gradle 官方源慢（阿里云 init 镜像）、AGP 9.1.0 vs 3.50.3 门槛（改用上游指定的 3.47.7）、sqlite3 hook 的 GitHub 下载（镜像 + 哈希校验）、中文 SDK 路径导致 jni ninja 失败（SDK 移到 `D:\android-sdk`）、runtime 资产路径修正（`assets/runtime`）；
- 另外已交付 **DSH Go Lite v0.4.0**（arm32+arm64 通用 APK），它实际满足原需求的大部分功能目标，并补上 32 位。

## 2. 上游改造的真实规模（可核对）

在 `D:\dsh-go-work\upstream-atomgit`（commit `19fe13d`，versionName 2.1.1）上统计：

| 范围 | 文件数 | Dart 文件 | 行数约 |
| --- | ---: | ---: | ---: |
| `app/lib` | 2,267 | 1,601 | 848,687 |
| `packages`（含酒馆等本地包） | 1,295 | 1,073 | 446,275 |
| `app/android/app/src/main/kotlin` | 458 | — | — |
| `app/test` | 3,042 | 1,788 | 489,452 |
| `runtime` | 2,264 | 33 | — |

- `app/lib/ui` 下有 **43 个功能模块目录**：agents、bots、chat、community、companion、engine、engine_settings、forum、hive、launch、modes、pets、phone、plugins、providers、remote、share、share_hosted、speech、tavern、terminal、theme、whale_island、workshop、workspace、…；其中仅 `*_page.dart` / `*_screen.dart` 就有 **168 个**。
- 官方 release APK 的 manifest 已申请大量权限（INTERNET、RECEIVE_BOOT_COMPLETED、FOREGROUND_SERVICE_*、MEDIA_PROJECTION、PACKAGE_USAGE_STATS、LOCATION、MICROPHONE 等）；“删功能”不只是隐藏入口，还涉及权限、工作流、原生服务、状态、测试与资源。
- 在完整上游源码中搜索：`gguf` / `llama*` 文件名 **0 个**，内容提到 `llama.cpp|ggml|gguf` 的文件 **0 个**；`qwen` 文件名只有 `app/assets/agents/qwen.png` 图标。**上游确实没有任何本地 LLM 推理。**
- 上游 runtime（`runtime/build-runtime.sh`、productFlavors、官方 release）：**只有 arm64-v8a 与 x86_64**，没有 `armeabi-v7a`。即使把上游 Flutter 改好，也不能沿用其 runtime 给 32 位手机。

## 3. 原需求逐项需要的工作量

| 需求 | 在上游 Flutter 工程里要做什么 | 难点 |
| --- | --- | --- |
| 只留聊天、酒馆 | 改导航/路由/首页；移除或禁用 agents、bots、phone、pets、companion、hive、forum、remote、terminal、whale_island、workshop 等入口、页面、服务、权限与 l10n；处理大量引用和测试 | 功能互相引用、跨模块状态、原生 Android 服务；需大范围删改，回归面极大 |
| 删掉本地人物 | 清理宠物/伴侣/Whale Island 等内置资源与入口；酒馆默认无预置卡 | 上游 assets/状态/插件与这些模块耦合 |
| 保留/实现本地 Qwen | 把 llama.cpp + GGUF 带进工程；新增 JNI/FFI 或平台通道；接入模型渠道/对话生成路径；卸载/绕过外部 provider；替换 0.8B 生成、停止、上下文预算 | 上游用 Node/DSH 运行时、外部 OpenAI 兼容渠道；酒馆依赖外部 provider；需要新引擎层与跨语言接口。现成 `libstarbell.so` 是 JNI，Dart 不能直接调用 |
| API 兼容端口 | 把本项目 `ApiServer`（或 Dart 实现）并入 Flutter Android 宿主、随应用起停、与 UI 共享引擎；设置/状态 UI | 要新建 Android 服务/线程与 Flutter 状态桥；现有 `com.dshgo.lite` 类不能直接塞进 `io.github.ccch1mneyyy.dsh_app` 的 MVVM 结构 |
| 解除限制 | 在上游的对话/酒馆 prompt 组装链路中找到系统提示位置，加应用级开关与持久化 | 上游 prompt 由 DSH 运行时/多个 provider 组装，不在单一处；还要确保酒馆和 API 行为一致 |
| QQ/微信风 + 终末地风 + 切换 | 上游已有主题系统；需要新增两套完整主题/样式并切换；或替换大量 UI 组件 | 上游 UI 是 Material 体系、上千组件/主题 token；不是改一个颜色变量 |
| 32 位 | 上游没有 armv7 runtime；需要重建整套 Node/DSH 运行时或改成原生-only 引擎；并增加 android-arm flavor/引擎库 | **上游没有可用的 32 位 runtime**；这是硬限制（要重做 runtime 或架构） |

这相当于在 ~1,600 个 Dart 文件、84.8 万行的 App 代码与 44.6 万行的 packages 上做大范围产品裁剪 + 新引擎集成 + 主题重做，并保持可构建可测试。它**不是装完 Flutter 就能顺带完成**的工作；本轮目标先完成了“安装工具链 + 拉取源码 + 真实构建验证”。

## 4. 剩余方案（按推荐顺序）

### 方案 A（推荐，当前已有）：DSH Go Lite v0.4.0

- 已实现：本地 Qwen 0.8B、离线、OpenAI 兼容端口、仅聊天/酒馆、无预置角色卡（可建/导入/编辑/删除）、解除限制提示词开关、液态玻璃与 QQ/微信双主题切换（v0.4）、arm32+arm64 通用。
- 已验证：API 31 项、提示词/PNG 47 项、E2E 168 项、APK 静态 58 项；**无真机测试**。
- 与“上游 Flutter 修改版”的差别：不是 Flutter 代码，没有上游 Agent/手机操控/世界书等；这是按原需求删繁就简的有意结果。

### 方案 B：用 Flutter 做一个新的精简前端（不是改上游）

- 复用已装好的 Flutter 3.47.7；写 ~10–20 个 Dart 页面（聊天/酒馆/设置/角色卡编辑/API/主题），通过 MethodChannel/FFI 接现有 JNI 引擎；或把现有 Lite 的 Web UI 用 WebView 内嵌。
- 仍需要：Dart 侧 UI、平台通道、32 位引擎（我们有 armv7 `.so`，但 Flutter 工程里的 Android 宿主需新增）。
- 好处：真正用 Flutter/Dart；可以在较合理工作量内保持原需求目标；比在 1,600 文件上游上删改现实得多。**本轮未开始。**

### 方案 C：硬分叉上游（工程量大，需立项）

1. 冻结 v2.1.1；建立仅含聊天/酒馆的新入口与导航，先屏蔽而非删除其他模块；
2. 并行做本地引擎层（JNI/FFI）+ 模型渠道（把本地 Qwen 作为 provider 接入，优先让酒馆与简单聊天走本地）；
3. 再按需求删除/停用无关键（agents、phone、pets、companion、hive、forum…）与对应权限/服务；
4. 最后做主题（QQ/微信/终末地/切换）、无预置人物、解除限制与 API；
5. 32 位需要另行恢复：上游 Node/DSH runtime 没有 armv7；要么重建 armv7 运行时（超重且未必可行），要么彻底改成原生-only 的本地 Qwen 引擎。
- 预估不是本轮可完成的任务；适合多轮/多日独立迭代，需明确验收范围。

## 5. 本轮未做与原因

- 未修改上游业务代码（Dart/Kotlin），未做“只留聊天/酒馆”的裁剪，未在上游接入本地 Qwen/API/主题/解除限制。原因：范围如上，直接硬改风险与工作量远超本轮；当前可交付的、实际满足原需求的成品是 Lite v0.4.0。
- 未在真机/模拟器运行上游 debug 包或 Lite APK；无 Android 设备。
- 未从源码重建上游 runtime；使用官方 v2.1.2 APK 还原的 arm64 runtime（仅用于编译验证）。

## 6. 可继续使用的环境

- `D:\tools\flutter-3.47.7\flutter`（Flutter 3.47.7 / Dart 3.13.5）；`D:\tools\flutter`（3.50.3，备用）
- `D:\dsh-go-work\upstream-atomgit`（上游源码 + `runtime/out` 还原 + 成功构建缓存）
- `D:\android-sdk`（ASCII 路径 SDK，含 NDK 28.2、CMake 3.22.1、platforms 34/35/36）
- `D:\gradle-home`（Gradle 9.3.1 缓存 + `init.d/aliyun-mirrors.gradle`）、`D:\pub-cache`
- `D:\dsh-go-work\upstream-release\dsh-go-2.1.1-debug-arm64.apk`（未修改上游构建产物）
- 证据：`docs/test-results/upstream-flutter-build.txt`、`docs/test-results/upstream-flutter-build.log`
