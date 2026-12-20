# 不依赖 WebView 的实现路径评估

> 结论先说：**当前不建议重写。** 但如果一定要摆脱 WebView，成本最低、风险最小的路线是
> **把 WebView 内核换成 GeckoView**，而不是重写成 Compose / 原生 View。

## 一、为什么要考虑这件事

现在的 UI 全部跑在 `android.webkit.WebView` 里（`app/src/main/assets/ui/`，约 8.6k 行
HTML/CSS/JS）。这带来三个已经真实发生过的成本：

| 问题 | 已经踩过的坑 |
| --- | --- |
| **系统 WebView 版本碎片化** | Android 9 的旧内核（Chrome < 87）不支持 `inset` 简写，导致面板/抽屉没有可滚动区域，界面「能点不能滑」；v1.6.0 用 11 处显式 `top/right/bottom/left` 才绕过。 |
| **CSS 能力决定 UI 上限** | `backdrop-filter`、`gap`、`aspect-ratio`、`container query` 全部依赖内核版本；Apple HIG 那种精细排版很难在旧内核上还原。 |
| **安全面更大** | 应用内多了一整套浏览器引擎的攻击面（`file://` 页面 + JS bridge）。 |

## 二、四条可选路线

### 路线 A：换成 GeckoView（Firefox 内核）—— 推荐

- **做什么**：`WebView` → `GeckoView`。页面还是同一份 HTML/CSS/JS，**一行 UI 代码都不用改**。
- **可行性（已在本机实测）**：
  - `maven.mozilla.org` 可达，`org/mozilla/geckoview/geckoview` 的 AAR 能直接下载
    （例：`128.0.20240725162350`，HTTP 200，Content-Length 273,625,500）。
  - `dl.google.com`（androidx）、`repo1.maven.org`（Maven Central）、`plugins.gradle.org`
    全部可达，`gradle-8.7-bin.zip` 分发包 307 可跟随重定向。
- **代价**：APK 体积 **+270 MB**（本项目当前 915 MB，可接受但要重做构建脚本的资源打包）；
  GeckoView 自带资源，需要改 `package_apk.py` 的 assets 布局。
- **收益**：彻底摆脱「系统 WebView 版本」这个变量，Android 9 与 Android 15 渲染完全一致；
  现有 8.6k 行前端一行不改。
- **风险**：中。主要是首次启动内存和 GeckoView 与现有 JS bridge 的对接（`addJavascriptInterface`
  的等价物是 `GeckoSession.load()` + `AndroidBridge`）。

### 路线 B：Jetpack Compose 重写 —— 不推荐

- **做什么**：全部 UI 用 Compose 重建。
- **代价**：
  - 前端 8.6k 行（`app.js` 3.4k + `tavern.js` 681 + `markdown.js` 466 + `monet.js` 1k +
    CSS 2.3k）全部作废，等于重写 3–5k 行 Kotlin。
  - 项目**刻意不依赖 Gradle**（`scripts/build.ps1` 注释里写明「no Gradle / no Flutter」），
    因为打包两个 500 MB 的 GGUF 需要自定义 zipalign + apksigner 流程。引入 Gradle 意味着
    要同时解决 AGP 资源合并与巨型 asset 的存储策略。
  - 需要 Kotlin 编译器 + Compose Compiler 插件。`dl.google.com` 上
    `androidx/compose/compiler/1.5.15` 可下载（HTTP 200），但
    `repo1.maven.org` 上的 `kotlin-compiler` zip 返回 404，Gradle 发行包虽然 307 可跟随
    重定向，**实际拉取未验证**——这是路线 B 最大的未知数。
- **收益**：HIG 排版自由度和性能上限最高。
- **风险**：高。等于同时重写 UI 层和构建体系，且换掉的 8.6k 行已经通过 352 项 E2E 断言。

### 路线 C：原生 View / XML 布局 —— 不推荐

- **做什么**：用 `LinearLayout` / `RecyclerView` 等原生控件。
- **代价**：同样要重写全部 UI；且**没有 androidx 就用不了 `RecyclerView`**——而
  `dl.google.com` 的 androidx AAR 虽然可下载（实测 `recyclerview-1.3.2.aar` 200），
  但需要把 AAR 拆开、把 `classes.jar` 过一遍 `d8`、再手工合并 `res/`，
  会打破现在「javac → d8 → aapt2」这条干净的自定义流水线。
- **收益**：几乎没有——Compose 已经能做到原生 View 的全部效果，且代码量更少。
- **风险**：高，收益低。

### 路线 D：把渲染搬出应用（云端 H5 / 小程序）—— 不适用

- 与「本地模型离线可用」的产品前提直接冲突，排除。

## 三、如果一定要做，建议的顺序

1. **先做路线 A 的可行性验证**：写一个最小 Activity，嵌入 GeckoView 加载现有
   `assets/ui/index.html`，确认 JS bridge 能通。这一步不改产品代码，风险可控。
2. 验证通过后再决定是否全量切换。切换过程中 GeckoView 和系统 WebView 可以共存
   （用一个开关决定用哪个 Activity），随时回退。
3. **路线 B/C 只在「Apple HIG 精确还原」成为硬需求、且有人力投入时再启动。**

## 四、当前已采取的折中（v1.6.0 起）

在不改架构的前提下，把 WebView 的坑填掉：

- 全面弃用 `inset` 简写，改显式四边（11 处），修好 Android 9 的滚动。
- `#app` 从 `transform: translateX(-50%)` 改为 `left/right: 0 + margin: auto`，
  老内核的滚动容器不再失效。
- 补 `-webkit-overflow-scrolling: touch` 与 `@supports not (gap: 1px)` 的 flex gap 兜底。
- 用反射读 `WebView.getCurrentWebViewPackage()` 的版本号，旧内核在设置里给出
  「去应用商店更新 Android System WebView」的提示。

## 五、附：本机工具链实测（2026-12-20）

| 目标 | 结果 |
| --- | --- |
| `maven.mozilla.org` GeckoView AAR | 200，可下载（273 MB） |
| `dl.google.com` androidx / Compose Compiler | 200，可下载 |
| `repo1.maven.org` Maven Central | 200（`gson`、`kotlin-stdlib` 可取） |
| `plugins.gradle.org` Kotlin Gradle 插件 | 200（pom 可取） |
| `services.gradle.org` Gradle 8.7 分发包 | 307（可跟随重定向，未实际下载） |
| `github.com` release 直链 | **502（代理拦截）** ← `llama-cpp-python` 预编译轮子因此装不上 |
| NDK 28.2 + CMake 3.22.1 + ninja | 可用，`.so` 已成功重编（arm64 / armv7） |
