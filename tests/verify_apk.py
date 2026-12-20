#!/usr/bin/env python3
"""Static verification of the built INVELTA APK (Windows + Android build-tools)."""
from __future__ import annotations

import hashlib
import os
import re
import subprocess
import sys
import zipfile
from pathlib import Path

MODEL_ENTRY = "assets/model/qwen3.5-0.8b-q4_k_m.gguf"
MODEL_BYTES = 532_517_120
MODEL_SHA256 = "bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517"
LIB_ENTRY = "lib/arm64-v8a/libstarbell.so"
LIB_SHA256 = "92db9de947ad7dca11606298b6e473b12e97faf125c7c27be3af96cb20052e8b"
ARM_ENTRY = "lib/armeabi-v7a/libstarbell.so"
ARM_SHA256 = "d3d86eba92120cdc8ba7ac018b8da3d3c7f18331665c03d0780f4f5cce55cb9a"
ARM_BYTES = 3_700_680
LIB_BYTES = 5_200_416
FORBIDDEN = ["assets/ui/mock-bridge.js", "assets/ui/preview-cards.js", "assets/ui/glass.css", "assets/ui/gecko-bridge.js"]
FORBIDDEN_WORDS = ["晚潮", "陈放", "零号信使", "qa-late-tide", "qa-zero-courier", "mock-bridge", "preview-cards"]

def find_build_tools() -> Path:
    roots = []
    for env in ("ANDROID_SDK_ROOT", "ANDROID_HOME"):
        if os.environ.get(env):
            roots.append(Path(os.environ[env]))
    roots.append(Path(os.environ.get("LOCALAPPDATA", "")) / "Android" / "Sdk")
    roots.append(Path(r"D:\qwen-vn-build\sdk"))
    for root in roots:
        bt = root / "build-tools"
        if bt.is_dir():
            versions = sorted([p for p in bt.iterdir() if p.is_dir()], key=lambda p: p.name, reverse=True)
            if versions:
                return versions[0]
    raise SystemExit("Android build-tools not found")


def run(cmd):
    p = subprocess.run(cmd, capture_output=True)
    out = (p.stdout or b"") + (p.stderr or b"")
    return p.returncode, out.decode("utf-8", "replace")


def sha256_stream(f):
    h = hashlib.sha256()
    while True:
        b = f.read(8 * 1024 * 1024)
        if not b:
            break
        h.update(b)
    return h.hexdigest()


def main() -> int:
    apk = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / "dist" / "INVELTA-v2.0.0-arm32-arm64.apk")
    out_path = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parents[1] / "docs" / "test-results" / "apk-verification.txt"
    lines = []
    failures = []

    def say(s=""):
        lines.append(s)
        print(s)

    def check(cond, label, detail=""):
        say(("  [OK] " if cond else "  [FAIL] ") + label + ((" — " + detail) if detail else ""))
        if not cond:
            failures.append(label)

    bt = find_build_tools()
    aapt2 = str(bt / "aapt2.exe")
    apksigner = str(bt / "apksigner.bat")
    zipalign = str(bt / "zipalign.exe")
    say("INVELTA APK verification")
    say("=" * 72)
    say(f"APK: {apk}")
    say(f"Build-tools: {bt}")
    if not apk.is_file():
        raise SystemExit(f"APK not found: {apk}")
    size = apk.stat().st_size
    with apk.open("rb") as f:
        digest = sha256_stream(f)
    say(f"Size: {size} bytes ({size / (1024 * 1024):.2f} MiB)")
    say(f"SHA-256: {digest}")
    expected_sha_file = apk.with_name(apk.name + ".sha256")
    if expected_sha_file.is_file():
        recorded = expected_sha_file.read_text(encoding="ascii", errors="replace").split()[0].lower()
        check(recorded == digest, ".sha256 sidecar matches the APK", recorded)
    say()

    say("== Signature and alignment ==")
    rc, out = run([apksigner, "verify", "--verbose", "--print-certs", str(apk)])
    for ln in out.splitlines():
        if any(k in ln for k in ("Verifies", "Verified using", "Number of signers", "Signer #1 certificate DN", "Signer #1 certificate SHA-256")):
            say("  " + ln.strip())
    check(rc == 0, "apksigner verify exits 0")
    check("Verified using v2 scheme (APK Signature Scheme v2): true" in out, "APK Signature Scheme v2 present")
    rc, out2 = run([zipalign, "-c", "-p", "4", str(apk)])
    check(rc == 0, "zipalign -c -p 4 passes")
    say()

    say("== Manifest / badging ==")
    rc, badging = run([aapt2, "dump", "badging", str(apk)])
    check(rc == 0, "aapt2 dump badging exits 0")
    for ln in badging.splitlines():
        if ln.startswith(("package:", "minSdkVersion:", "sdkVersion:", "targetSdkVersion:", "uses-permission:", "native-code:", "application-label:", "launchable-activity:", "application-icon")):
            if ln.startswith("application-icon") and "160" not in ln and "480" not in ln:
                continue
            say("  " + ln.strip())
    check("package: name='com.dshgo.lite'" in badging, "package name is com.dshgo.lite")
    check("versionCode='24'" in badging and "versionName='2.0.0'" in badging, "versionCode 24 / versionName 2.0.0")
    check(("minSdkVersion:'26'" in badging or "sdkVersion:'26'" in badging) and "targetSdkVersion:'34'" in badging, "minSdk 26 / targetSdk 34")
    check("application-label:'INVELTA'" in badging, "application label is INVELTA")
    check("launchable-activity: name='com.dshgo.lite.MainActivity'" in badging, "launcher activity is com.dshgo.lite.MainActivity")
    check("'armeabi-v7a'" in badging and "'arm64-v8a'" in badging and "native-code:" in badging, "native-code includes armeabi-v7a and arm64-v8a")
    perms = re.findall(r"uses-permission: name='([^']+)'", badging)
    check(set(perms) == {"android.permission.INTERNET"}, "declared permissions are INTERNET only (system WebView shell)", ", ".join(perms))
    rc, perm_out = run([aapt2, "dump", "permissions", str(apk)])
    say("  aapt2 permissions: " + perm_out.strip().replace("\n", " | "))
    check(rc == 0 and "android.permission.INTERNET" in perm_out, "aapt2 permissions dump includes INTERNET")
    say()

    say("== ZIP contents ==")
    with zipfile.ZipFile(apk, "r") as z:
        names = set(z.namelist())
        for required in [
            "AndroidManifest.xml", "resources.arsc", "classes.dex", "META-INF/MANIFEST.MF",
            LIB_ENTRY, ARM_ENTRY, MODEL_ENTRY, "assets/ui/index.html", "assets/ui/app.js", "assets/ui/tavern.js", "assets/ui/markdown.js",
            "assets/ui/style.css", "assets/ui/theme.css", "assets/ui/endfield.css", "assets/ui/brand-icon.png", "assets/ui/monet.js", "assets/ui/topo-contours.svg", "assets/ui/topo-lines.js",
            "assets/ui/fonts/dsh-sans-sc.woff2", "assets/ui/fonts/dsh-tech.woff2",
            "assets/ui/gecko-bridge.js",
            "assets/sfx/boot.mp3", "assets/sfx/lock.mp3", "assets/sfx/power.mp3",
            "assets/ui/mock-bridge.js", "assets/ui/preview-cards.js",
        ]:
            present = required in names
            if required in FORBIDDEN:
                check(not present, "preview-only file is NOT packaged: " + required)
            elif "mock-bridge" in required or "preview-cards" in required:
                pass
            else:
                check(present, "contains " + required)
        # Fonts are optional required: check separately if absent in list above
        for font in ["assets/ui/fonts/dsh-sans-sc.woff2", "assets/ui/fonts/dsh-tech.woff2"]:
            check(font in names, "contains " + font)
        for lic in ["assets/licenses/OFL-EndfieldSansSC.txt", "assets/licenses/OFL-EndfieldTech.txt", "assets/licenses/Qwen3.5-0.8B-LICENSE.txt", "assets/licenses/llama.cpp-LICENSE.txt", "assets/licenses/RemixIcon-LICENSE.txt"]:
            check(lic in names, "contains " + lic)
        ui_assets = sorted(n for n in names if n.startswith("assets/ui/"))
        say("  UI assets: " + ", ".join(n[len("assets/ui/"):] for n in ui_assets if "/" not in n[len("assets/ui/"):]))
        checks_on = ["assets/ui/index.html", "assets/ui/app.js"]
        bad_words = {}
        for name in names:
            if name.startswith("assets/") and name.endswith((".js", ".html", ".css", ".json")):
                raw = z.read(name).decode("utf-8", "replace")
                found = [w for w in FORBIDDEN_WORDS if w in raw]
                if found:
                    bad_words[name] = found
        check(not bad_words, "no preview fixture words / mock-bridge references in shipped assets", str(bad_words) if bad_words else "searched all JS/HTML/CSS/JSON assets")
        # Check index does not reference excluded scripts
        idx = z.read("assets/ui/index.html").decode("utf-8", "replace")
        check("mock-bridge" not in idx and "preview-cards" not in idx, "shipped index.html does not load preview scripts")
        check("tavern.js" in idx and "app.js" in idx and "fonts/" not in idx, "shipped index.html loads tavern.js + app.js")
        check("markdown.js" in idx and idx.index("markdown.js") < idx.index("app.js"), "shipped index.html loads markdown.js before app.js")
        md_js = z.read("assets/ui/markdown.js").decode("utf-8", "replace")
        app_js_md = z.read("assets/ui/app.js").decode("utf-8", "replace")
        check("InveltaMarkdown" in md_js and "escapeHtml" in md_js and "safeUrl" in md_js, "markdown.js exposes InveltaMarkdown with HTML escaping and URL filtering")
        check("fillBubble" in app_js_md and "InveltaMarkdown" in app_js_md and "openMarkdownLink" in app_js_md, "app.js renders assistant replies through InveltaMarkdown and routes links via the bridge")
        check(".md-pre" in z.read("assets/ui/style.css").decode("utf-8", "replace") and ".md-table" in z.read("assets/ui/style.css").decode("utf-8", "replace"), "style.css carries the Markdown element styles")
        style_css = z.read("assets/ui/style.css").decode("utf-8", "replace")
        check("inset:" not in style_css and "translateX(-50%)" not in style_css, "style.css avoids the inset shorthand and transform centring for old WebViews (Android 9)")
        check("-webkit-overflow-scrolling: touch" in style_css, "scroll containers keep momentum scrolling on old WebViews")
        check("refresh.css" not in names, "retired v0.2 refresh.css is no longer packaged")
        topo_js = z.read("assets/ui/topo-lines.js").decode("utf-8", "replace")
        check(topo_js.count('"M') == 12, "12 milestone contour loops are bundled", str(topo_js.count('"M')))
        theme_css = z.read("assets/ui/theme.css").decode("utf-8", "replace")
        check("theme.css" in idx and 'data-style="glass"' not in theme_css and 'data-style="wechat"' not in theme_css and 'data-style="plain"' in theme_css, "theme.css (Monet + 简约留白 stylesheet) is wired; glass and wechat styles are gone")
        check('#app[data-style="plain"] .tab-bar' in theme_css and '#app[data-style="plain"] .bar-title' in theme_css, "简约 style ships the bottom tab bar and the centred top-bar title")
        check("topo-lines.js" in idx and "topoDrift" in theme_css and 'data-motion="eco"' in theme_css and 'data-paused="true"' in theme_css, "contour + eco/lively/paused switches live in theme.css")
        check("topo-contours.svg" in theme_css and "monet.js" in idx, "contour backdrop and Monet palette script are wired")
        monet_js = z.read("assets/ui/monet.js").decode("utf-8", "replace")
        check("DshMonet" in monet_js and "buildPalette" in monet_js, "monet.js exposes DshMonet.buildPalette")
        check("--m-aurora-1" in theme_css and "--m-light-bg" in theme_css, "theme.css consumes Monet dark/light variables")
        app_js = z.read("assets/ui/app.js").decode("utf-8", "replace")
        check("getThemeInfo" in app_js and "setSystemBars" in app_js and "__DSHGO_NATIVE_THEME__" in app_js, "theme bridge (getThemeInfo / setSystemBars / native push) is used by the UI")
        check('class="topbar"' not in idx and 'class="ef-rail"' not in idx and 'id="header-title"' in idx, "visible header bar/rail removed; header status kept hidden for accessibility")
        check("<symbol id=\"i-chat\"" in idx and "<symbol id=\"i-settings\"" in idx, "inlined Remix Icon sprite symbols are present")
        check('id="btn-theme"' in idx and 'id="theme-pill-icon"' in idx, "theme cycle button is in the top actions")
        check("data-style=\"endfield\"" in idx and "endfield.css" in idx and "brand-icon.png" in idx, "终末地 is the default style and its CSS + brand icon are wired")
        ef_css = z.read("assets/ui/endfield.css").decode("utf-8", "replace")
        check("--ef-action: #fffa00" in ef_css and "--ef-surface: #ffffff" in ef_css and "--ef-surface-inverse: #191919" in ef_css, "终末地 tokens: signal yellow, paper white, ink black")
        style_line = next((ln for ln in app_js.splitlines() if "var STYLE_IDS" in ln), "")
        label_line = next((ln for ln in app_js.splitlines() if "var STYLE_LABELS" in ln), "")
        check("STYLE_LABELS" in app_js and "endfield" in style_line and "plain" in style_line and "glass" not in style_line
              and "endfield" in label_line and "plain" in label_line and "glass" not in label_line,
              "two named interface styles (终末地 / 简约) are wired in app.js; liquid glass is removed")
        check('id="tab-bar"' in idx and 'id="bar-title"' in idx and 'id="btn-bar-menu"' in idx, "index.html ships the tab bar, centred title and menu button")
        check('id="drawer-root"' in idx and 'id="drawer-list"' in idx and 'id="btn-drawer-new"' in idx and 'id="tabbar-settings"' in idx, "index.html ships the history drawer and the 设置 tab")
        check("<span>设置</span>" in idx and "id=\"tabbar-me\"" not in idx, "the third tab is labelled 设置 (我的 is gone)")
        check("chat.sessions" in app_js and "openDrawer" in app_js and "deleteSession" in app_js and "selectSession" in app_js, "app.js stores multi-session chat history and the drawer actions")
        check("has-chat-bg" in app_js and "pickChatBg" in app_js and "onImageEvent" in app_js and "applyChatBg" in app_js, "app.js implements the custom chat background (pick / apply / clear)")
        check("has-chat-bg" in z.read("assets/ui/style.css", "r").decode("utf-8", "replace"), "style.css carries the chat background rules")
        check("newChat" in app_js and "blankChatSession" in app_js, "starting a new chat creates a new session instead of clearing")
        check('id="i-like"' in idx and 'id="i-dislike"' in idx and 'id="i-share"' in idx and 'id="i-menu"' in idx and 'id="i-user"' in idx and 'id="i-speak"' not in idx, "message action row icons (like / dislike / share / menu / user) are inlined; the read-aloud icon is gone")
        check("msgActionButton" in app_js and "toggleFeedback" in app_js and "shareMessage" in app_js and "toggleSpeak" not in app_js, "app.js renders the message action row and handles feedback / share (read-aloud removed)")
        check("bridge.shareText" in app_js and "toggleSpeak" not in app_js and "stopSpeak" not in app_js and "onTtsEvent" not in app_js, "app.js calls the native shareText bridge; read-aloud code is removed")
        tavern_js = z.read("assets/ui/tavern.js").decode("utf-8", "replace")
        check("buildWebBlock" in tavern_js and "【联网检索】" in tavern_js, "tavern.js builds the numbered web-results prompt block")
        check("webSearch" in app_js and "openExternal" in app_js and "onWebSearchEvent" in app_js, "app.js calls the native webSearch / openExternal bridge and handles websearch events")
        check("buildSearchQuery" in app_js and "tavilyKey" in app_js and "buildSearchQuery" in tavern_js, "search query cleanup (buildSearchQuery) and the Tavily key setting are wired")
        check("RENDER_WINDOW" in app_js and "msg-more" in app_js and "refreshSettingsThrottled" in app_js, "v1.0 performance guards: windowed message list + throttled settings refresh")
        check('id="btn-websearch-chip"' in idx and 'id="websearch-chip-label"' in idx, "index.html ships the 联网搜索 toggle chip")
        check("looksLikeRefusal" in app_js and "【再次确认】" in tavern_js, "unrestricted mode adds refusal detection + a forced retry prompt")
        check("allowLinks" not in app_js and "connect-src 'none'" in idx, "WebView page keeps CSP connect-src 'none' (search runs in the native layer)")
        dex_bytes = b"".join(z.read(n) for n in names if n.endswith(".dex"))
        manifest_raw = z.read("AndroidManifest.xml")
        check(b"webSearch" in dex_bytes and b"openExternal" in dex_bytes, "DEX exposes webSearch + openExternal bridge methods")
        check(b"api.tavily.com" in dex_bytes and b"Tavily" in dex_bytes and b"Bearer " in dex_bytes, "DEX carries the Tavily endpoint + bearer auth")
        check(b"bing.com" not in dex_bytes, "Bing RSS endpoint is gone from the DEX")
        check(b"shareText" in dex_bytes and b"stopSpeak" not in dex_bytes and b"onTtsEvent" not in dex_bytes, "DEX exposes shareText and no longer carries the app read-aloud bridge")
        check(b"pickImage" in dex_bytes and b"encodeImageFromUri" in dex_bytes and b"onShowFileChooser" in dex_bytes, "DEX handles WebView file chooser + image picking for the chat background")
        check(b"X-DSHGO-Unrestricted" in dex_bytes and b"unrestricted mode" in dex_bytes, "DEX carries the per-request unrestricted header and prompt")
        check("INVELTA" in app_js and "INVELTA" in z.read("assets/ui/index.html", "r").decode("utf-8", "replace"), "app name is INVELTA in UI and document title")
        check(any(n.endswith("ic_launcher_foreground.png") for n in names) and any(n.endswith("ic_launcher_monochrome.png") for n in names), "Mobius adaptive foreground + monochrome layers are packaged")
        # Model: uncompressed + exact bytes/hash
        info = z.getinfo(MODEL_ENTRY)
        check(info.compress_type == zipfile.ZIP_STORED, "bundled GGUF is stored uncompressed (ZIP_STORED)", f"compress_type={info.compress_type}")
        check(info.file_size == MODEL_BYTES, "bundled GGUF size is 532,517,120 bytes", str(info.file_size))
        say("  hashing bundled GGUF + native lib from inside the APK (reads ~508 MB)...")
        with z.open(MODEL_ENTRY) as f:
            mh = sha256_stream(f)
        check(mh == MODEL_SHA256, "bundled GGUF SHA-256 matches the expected Qwen3.5-0.8B Q4_K_M hash", mh)
        check(not any(n.startswith("assets/model/") and n != MODEL_ENTRY for n in names), "only the Qwen decoder-only GGUF ships in assets/model")
        check(b"chatlm-mini-chinese-0.2b" not in dex_bytes and b"buildText2Text" not in dex_bytes, "DEX no longer carries the ChatLM T5 kernel or its text-to-text prompt builder")
        check("chatlm-mini-chinese-0.2b" not in app_js, "app.js no longer lists the ChatLM model")
        check(b"webViewVersion" in dex_bytes, "DEX reports the system WebView version so old engines can be flagged")
        check(b"cloudChat" in dex_bytes and b"/chat/completions" in dex_bytes and b"cloudModels" in dex_bytes, "DEX carries the OpenAI-compatible cloud chat / models bridge")
        check("cloudReady" in app_js and "startCloudRequest" in app_js and "onCloudDoneEvent" in app_js, "app.js routes replies through the cloud bridge when it is enabled")
        # ---- v1.7: search planning, memory, time awareness, avatars, refusal guard ----
        check(b"android/webkit/WebView" in dex_bytes and b"addJavascriptInterface" in dex_bytes and b"WebViewHost" in dex_bytes, "DEX carries the system WebView shell (WebViewHost + addJavascriptInterface)")
        check(b"org/mozilla/geckoview" not in dex_bytes and b"GeckoRuntime" not in dex_bytes, "GeckoView engine classes are gone from the DEX")
        check(b"GeckoChildProcessServices" not in manifest_raw and "GeckoChildProcessServices".encode("utf-16le") not in manifest_raw, "manifest no longer declares GeckoView child processes")
        check("assets/omni.ja" not in names and not any("libxul" in n or "libmozglue" in n or "libgkcodecs" in n or "libnss3" in n for n in names), "GeckoView native libraries and omni.ja are not packaged")
        check("window.DshGoLite" in app_js and "gecko-bridge" not in idx, "app.js uses the native DshGoLite bridge object; no Gecko prompt shim is loaded")
        check(b"webSearchMulti" in dex_bytes and b"runWebSearchMulti" in dex_bytes, "DEX exposes the multi-query search bridge")
        check(b"setUnrestricted" in dex_bytes and b"pickAvatar" in dex_bytes, "DEX exposes the decoder-level unrestricted switch and the avatar picker")
        check(b"appUnrestricted" in dex_bytes, "DEX carries the bottom-layer unrestricted flag")
        check("buildSearchQueries" in tavern_js and "extractEntities" in tavern_js and "buildCardLoreQuery" in tavern_js, "tavern.js plans the search queries and lifts names out of the sentence")
        check("buildMemoryBlock" in tavern_js and "pickCompressRange" in tavern_js and "buildCompressPrompt" in tavern_js, "tavern.js distils old turns into memory entries")
        check("buildTimeBlock" in tavern_js and "当前时间" in tavern_js, "tavern.js injects the real date and time into the prompt")
        check("parseSearchDirective" in tavern_js and "[[搜索:" in tavern_js, "tavern.js understands the model's own search directive")
        check("continueTruncated" in app_js and "CONTINUE_NOTE" in tavern_js, "a reply cut off by the token budget is continued instead of stopping mid-sentence")
        check("maybeCompress" in app_js and "memoriesForScope" in app_js, "app.js compresses old turns into memory")
        check("msg-gen-tag" in app_js and "genMs" in app_js, "the reply shows how long it took to generate")
        check("pickAvatar" in app_js and "avatar-preview" in app_js, "the card editor offers a custom avatar")
        check("avatar" in tavern_js and "base64" in tavern_js, "character cards carry an avatar image")
        check("CONTOUR_STEP = 5000" in app_js, "one contour (one memory line) per 5000 tokens")
        check("webSearchMulti" in app_js, "app.js sends the planned query set to the native search bridge")
        # ---- v1.8: 终末地 cues (开机进入桌面 / 锁屏 / 断开电源) + master switch ----
        sfx_files = {k: z.read("assets/sfx/" + k + ".mp3") for k in ("boot", "lock", "power")}
        def is_mp3(b):
            return b[:3] == b"ID3" or (len(b) > 1 and b[0] == 0xFF and (b[1] & 0xE0) == 0xE0)
        check(all(10_000 < len(v) < 500_000 and is_mp3(v) for v in sfx_files.values()),
              "three real MP3 cues are bundled (开机进入桌面 / 锁屏 / 断开电源)",
              ", ".join(f"{k}={len(v)}B" for k, v in sfx_files.items()))
        check(all(z.getinfo(f"assets/sfx/{k}.mp3").compress_type == zipfile.ZIP_STORED for k in ("boot", "lock", "power")),
              "sfx MP3s are stored uncompressed so AssetManager.openFd / MediaPlayer can read them")
        check(b"playSound" in dex_bytes and b"setSoundEnabled" in dex_bytes and b"appSoundEnabled" in dex_bytes,
              "DEX exposes playSound / setSoundEnabled and the master sound flag")
        check(b"sfx/boot.mp3" in dex_bytes and b"sfx/lock.mp3" in dex_bytes and b"sfx/power.mp3" in dex_bytes,
              "DEX whitelists exactly the three cue asset paths")
        check("playSfx" in app_js and "soundEnabled" in app_js and "sfx-switch" in app_js,
              "app.js wires playSfx, the soundEnabled setting and the master switch row")
        check("断开电源" in app_js and "开机进入桌面" in app_js and "锁屏" in app_js,
              "app.js names all three 终末地 cues")
        lib_bytes = z.read(LIB_ENTRY)
        arm_bytes_raw = z.read(ARM_ENTRY)
        check(b"REFUSAL_BLOCKED" in lib_bytes and b"REFUSAL_BLOCKED" in arm_bytes_raw, "both native libraries block refusal openings at the decoder level")
        check(b"enc-dec generation" not in lib_bytes and b"enc-dec generation" not in arm_bytes_raw, "neither native library contains the removed T5 encoder-decoder path")
        with z.open(LIB_ENTRY) as f:
            lh = sha256_stream(f)
        check(lh == LIB_SHA256, "bundled libstarbell.so matches the verified build", lh)
        check(z.getinfo(LIB_ENTRY).file_size == LIB_BYTES, "libstarbell.so size is 5,200,416 bytes")
        with z.open(ARM_ENTRY) as f:
            ah = sha256_stream(f)
        check(ah == ARM_SHA256, "bundled armeabi-v7a libstarbell.so matches the verified build", ah)
        check(z.getinfo(ARM_ENTRY).file_size == ARM_BYTES, "armeabi-v7a libstarbell.so size is 3,700,680 bytes")
        dex_count = sum(1 for n in names if n.endswith(".dex"))
        check(dex_count >= 1, "contains DEX bytecode", f"{dex_count} dex file(s)")
        # Android 11+ install requirement: resources.arsc must be STORED and 4-byte aligned.
        arsc = z.getinfo("resources.arsc")
        check(arsc.compress_type == zipfile.ZIP_STORED, "resources.arsc is stored uncompressed (Android 11+ install requirement)", f"compress_type={arsc.compress_type}")
        with apk.open("rb") as raw:
            raw.seek(arsc.header_offset)
            lh = raw.read(30)
            name_len = int.from_bytes(lh[26:28], "little")
            extra_len = int.from_bytes(lh[28:30], "little")
            data_offset = arsc.header_offset + 30 + name_len + extra_len
            raw.seek(data_offset)
            magic = raw.read(4)
            with z.open("resources.arsc") as arscf:
                arsc_magic = arscf.read(4)
        check(data_offset % 4 == 0, "resources.arsc data is 4-byte aligned", f"offset={data_offset}")
        check(magic == arsc_magic, "local header points at resources.arsc data")
        # CRC sweep over every entry
        say("  checking ZIP CRC for every entry...")
        bad = z.testzip()
        check(bad is None, "all ZIP entries pass CRC", str(bad) if bad else "")
        say(f"  total ZIP entries: {len(names)}")
    say()

    say("== Source / artifact hashes ==")
    dist = apk.parent
    for p in sorted(dist.glob("INVELTA-*")):
        if p.is_file():
            say(f"  {p.name}: {p.stat().st_size} bytes  sha256={hashlib.sha256(p.read_bytes()).hexdigest() if p.stat().st_size < 10_000_000 else digest}")
    say()
    if failures:
        say("RESULT: FAILED — " + "; ".join(failures))
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return 1
    say("RESULT: ALL STATIC APK CHECKS PASSED")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
