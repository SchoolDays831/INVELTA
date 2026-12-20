package com.dshgo.lite;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.WallpaperColors;
import android.app.WallpaperManager;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.res.AssetFileDescriptor;
import android.content.res.Configuration;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.StatFs;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.widget.FrameLayout;

import com.starbell.echoes.NativeEngine;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.BufferedReader;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * INVELTA — a local-model chat/tavern shell built around a WebView UI.
 *
 * The UI never talks to the network. INTERNET permission serves three things:
 * the optional loopback OpenAI-compatible API server (ApiServer, binds
 * 127.0.0.1 by default), on-demand model downloads, and the opt-in web search
 * (webSearch → Tavily) whose snippets come back through a JS event.
 */
public class MainActivity extends Activity {
    private static final String TAG = "DshGoLite";
    private static final String APP_VERSION = "2.0.0";
    private static final String MODELS_DIR = "models";
    private static final String DOWNLOAD_UA = "INVELTA/" + APP_VERSION + " (Android; local model downloader)";
    private static final int BATCH_SIZE = 64;
    private static final String COLOR_DARK_BG = "#141414";
    private static final String COLOR_LIGHT_BG = "#ffffff";

    /**
     * Built-in or downloadable GGUF models. The built-in ones are extracted from
     * assets on first use; the 2B RP model is downloaded on demand from ModelScope
     * into the app-private models directory and verified against its SHA-256.
     */
    private static final class ModelSpec {
        final String id;
        final String shortName;
        final String displayName;
        final String apiId;
        final String fileName;
        final String assetPath;
        final long bytes;
        final String sha256;
        final String url;
        final String license;
        final String note;
        final boolean bundled;

        ModelSpec(String id, String shortName, String displayName, String apiId,
                  String fileName, String assetPath, long bytes, String sha256,
                  String url, String license, String note, boolean bundled) {
            this.id = id;
            this.shortName = shortName;
            this.displayName = displayName;
            this.apiId = apiId;
            this.fileName = fileName;
            this.assetPath = assetPath;
            this.bytes = bytes;
            this.sha256 = sha256;
            this.url = url;
            this.license = license;
            this.note = note;
            this.bundled = bundled;
        }
    }

    private static final ModelSpec MODEL_QWEN08 = new ModelSpec(
            "qwen3.5-0.8b", "Qwen3.5-0.8B", "Qwen3.5-0.8B Q4_K_M", "qwen3.5-0.8b",
            "qwen3.5-0.8b-q4_k_m.gguf", "model/qwen3.5-0.8b-q4_k_m.gguf",
            532517120L, "bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517",
            "", "Apache-2.0", "内置 · 0.8B · 轻量快速", true);
    private static final ModelSpec MODEL_2B_RP = new ModelSpec(
            "qwen3.5-2b-magic-rp", "Qwen3.5-2B-magic-RP", "Qwen3.5-2B-magic-RP Q4_K_M", "qwen3.5-2b-magic-rp",
            "Qwen3.5-2B-magic-RP-Q4_K_M.gguf", "",
            1274396416L, "d71c31ea44dbf92696cdf16bd91c8eaa9ee73f2eeba2ac250dc4ac6eaa91176d",
            "https://www.modelscope.cn/models/mfyxxxn/Qwen3.5-2B-magic-RP-gguf/resolve/master/Qwen3.5-2B-magic-RP-Q4_K_M.gguf",
            "Apache-2.0 · mfyxxxn", "下载 · 2B · 角色扮演", false);
    private static final ModelSpec[] MODELS = new ModelSpec[] { MODEL_QWEN08, MODEL_2B_RP };

    // System WebView-backed UI host; exposes the small surface MainActivity uses.
    private WebViewHost webView;
    private Bridge bridge;
    private Handler mainHandler;
    private ExecutorService engineExecutor;
    private final Object stateLock = new Object();

    private long engineHandle = 0L;
    private int loadedThreads = 0;
    private int loadedContext = 0;
    private volatile ModelSpec activeModel = MODEL_QWEN08;
    private volatile String loadedModelId = "";
    private volatile String downloadingModelId = "";
    private final AtomicBoolean downloadCancel = new AtomicBoolean(false);
    private String engineState = "idle";
    private String engineMessage = "";
    private JSONObject engineInfo = new JSONObject();
    private String engineError = "";

    private final Set<String> cancelIds = ConcurrentHashMap.newKeySet();
    private final ConcurrentHashMap<String, AtomicBoolean> cloudCancels = new ConcurrentHashMap<>();
    private volatile String activeRequestId = null;
    private final AtomicLong generationSequence = new AtomicLong(0L);
    private volatile boolean destroyed = false;

    // Optional loopback OpenAI-compatible API server.
    private final Object apiLock = new Object();
    private ApiServer apiServer = null;
    private volatile boolean apiUnrestricted = false;
    // What the current image picker is for: "background" or "avatar".
    private volatile String imagePurpose = "background";
    // 解除限制 for the in-app chat. Unlike the prompt-level nudge, this one
    // reaches the decoder: refusals are blocked at the sampling level.
    private volatile boolean appUnrestricted = false;
    // Global UI sound switch. The JS side decides which cue to play; this flag
    // is the last gate so a muted app never makes a sound from any entry point.
    private volatile boolean appSoundEnabled = true;
    private MediaPlayer sfxPlayer = null;
    private volatile String apiModelId = "qwen3.5-0.8b";

    // Device facts are collected once.
    private long totalMemMb = 0;
    private long availMemMb = 0;
    private boolean lowRam = false;
    private int cores = 4;
    private int defaultThreads = 4;
    private int defaultContext = 2048;

    // Last colors pushed by the UI so we can re-apply them after config changes.
    private View rootView;
    private volatile String lastSystemBarColor = "";
    private volatile boolean lastSystemBarLight = false;
    private BroadcastReceiver wallpaperReceiver;
    private boolean wallpaperReceiverRegistered = false;

    // Pending native picker request codes (WebView file chooser + image picker).
    private static final int REQ_PICK_IMAGE = 4102;


    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Neutral pre-paint colors: the UI immediately replaces them with Monet
        // palette values via bridge.setSystemBars() once the page boots.
        boolean night = (getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int startColor = Color.parseColor(night ? COLOR_DARK_BG : COLOR_LIGHT_BG);
        applySystemBars(night ? COLOR_DARK_BG : COLOR_LIGHT_BG, !night);
        mainHandler = new Handler(Looper.getMainLooper());
        engineExecutor = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "dshgo-engine");
            t.setPriority(Thread.NORM_PRIORITY + 1);
            return t;
        });

        collectDeviceInfo();
        bridge = new Bridge();
        webView = new WebViewHost(this, bridge, this::openFilePicker, startColor);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(startColor);
        rootView = root;
        root.addView(webView.getView(), new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        webView.loadUrl("file:///android_asset/ui/index.html");
    }

    /** Launched by WebViewHost when a page <input type=file> needs a picker. */
    private void openFilePicker(int requestCode) {
        if (destroyed) return;
        try {
            Intent i = new Intent(Intent.ACTION_GET_CONTENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("*/*");
            i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                    "application/json", "text/plain", "image/png", "application/octet-stream"});
            startActivityForResult(Intent.createChooser(i, "选择文件"), requestCode);
        } catch (Throwable t) {
            Log.w(TAG, "file picker failed: " + t.getMessage());
            if (webView != null) webView.onFileResult(null);
        }
    }

    private void collectDeviceInfo() {
        try {
            ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            am.getMemoryInfo(mi);
            totalMemMb = mi.totalMem / (1024L * 1024L);
            availMemMb = mi.availMem / (1024L * 1024L);
            lowRam = am.isLowRamDevice();
            cores = Runtime.getRuntime().availableProcessors();
            defaultThreads = Math.max(1, Math.min(4, cores));
            // 4 GB phones normally report about 3.5–3.9 GB usable. Keep the
            // standard 2048-token window there; smaller devices get 1024.
            defaultContext = (lowRam || totalMemMb < 3500) ? 1024 : 2048;
        } catch (Throwable t) {
            Log.w(TAG, "device info", t);
            defaultThreads = 4;
            defaultContext = 1024;
        }
    }

    @SuppressWarnings("deprecation")
    private void applyImmersiveMode() {
        if (webView == null) return;
        int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
        getWindow().getDecorView().setSystemUiVisibility(flags);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
        registerWallpaperWatcher();
        // Refresh uiMode + wallpaper colors in case the user changed either
        // while the app was in the background.
        pushThemeToUi();
    }

    @Override
    protected void onPause() {
        // Stop the current reply when leaving the app: on a 4 GB phone this
        // avoids burning battery and thermal headroom in the background.
        String id = activeRequestId;
        if (id != null) cancelIds.add(id);
        unregisterWallpaperWatcher();
        if (webView != null) webView.onPause();
        super.onPause();
    }

    // ---------------------------------------------------------------------
    // Monet dynamic color: wallpaper seed + system bar colors
    // ---------------------------------------------------------------------

    private boolean systemIsDark() {
        return (getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    /** Primary wallpaper color as #rrggbb, or "" when unavailable. */
    private String wallpaperSeedHex() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1) return "";
        try {
            WallpaperManager wm = WallpaperManager.getInstance(this);
            WallpaperColors wc = null;
            try {
                wc = wm.getWallpaperColors(WallpaperManager.FLAG_SYSTEM);
            } catch (Throwable ignored) {}
            if (wc == null) {
                try {
                    wc = wm.getWallpaperColors(WallpaperManager.FLAG_LOCK);
                } catch (Throwable ignored) {}
            }
            if (wc == null) return "";
            Color primary = wc.getPrimaryColor();
            if (primary == null) return "";
            return String.format(Locale.US, "#%06x", primary.toArgb() & 0x00FFFFFF);
        } catch (Throwable t) {
            return "";
        }
    }

    private JSONObject buildThemeInfo() {
        JSONObject o = new JSONObject();
        try {
            String seed = wallpaperSeedHex();
            o.put("seed", seed);
            o.put("seedSource", seed.isEmpty() ? "none" : "wallpaper");
            o.put("dark", systemIsDark());
            o.put("sdk", Build.VERSION.SDK_INT);
            // System Material You (MaterialColorUtilities) starts at Android 12.
            o.put("monet", Build.VERSION.SDK_INT >= 31);
            o.put("version", APP_VERSION);
        } catch (Throwable ignored) {}
        return o;
    }

    private void pushThemeToUi() {
        if (destroyed || webView == null) return;
        final String payload = buildThemeInfo().toString();
        runOnUiThread(() -> {
            if (webView == null || destroyed) return;
            webView.evaluateJavascript(
                    "(window.__DSHGO_NATIVE_THEME__ && window.__DSHGO_NATIVE_THEME__(" + payload + ")) || false",
                    null);
        });
    }

    private void registerWallpaperWatcher() {
        if (wallpaperReceiverRegistered || wallpaperReceiver != null) return;
        try {
            wallpaperReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    pushThemeToUi();
                }
            };
            IntentFilter f = new IntentFilter("android.intent.action.WALLPAPER_CHANGED");
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(wallpaperReceiver, f, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(wallpaperReceiver, f);
            }
            wallpaperReceiverRegistered = true;
        } catch (Throwable t) {
            wallpaperReceiver = null;
            wallpaperReceiverRegistered = false;
        }
    }

    private void unregisterWallpaperWatcher() {
        if (!wallpaperReceiverRegistered || wallpaperReceiver == null) return;
        try {
            unregisterReceiver(wallpaperReceiver);
        } catch (Throwable ignored) {}
        wallpaperReceiver = null;
        wallpaperReceiverRegistered = false;
    }

    /**
     * Applies the Monet surface color to both system bars and picks matching
     * icon tint (dark icons on light backgrounds).
     */
    private void applySystemBars(String colorHex, boolean lightIconsBackground) {
        int color;
        String normalized = colorHex;
        try {
            color = Color.parseColor(colorHex);
        } catch (Throwable t) {
            boolean dark = systemIsDark();
            normalized = dark ? COLOR_DARK_BG : COLOR_LIGHT_BG;
            color = Color.parseColor(normalized);
            lightIconsBackground = !dark;
        }
        lastSystemBarColor = normalized;
        lastSystemBarLight = lightIconsBackground;
        try {
            Window w = getWindow();
            w.setStatusBarColor(color);
            w.setNavigationBarColor(color);
            View decor = w.getDecorView();
            int flags = decor.getSystemUiVisibility();
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            if (lightIconsBackground) {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                }
            }
            decor.setSystemUiVisibility(flags);
            if (webView != null) webView.setBackgroundColor(color);
            if (rootView != null) rootView.setBackgroundColor(color);
        } catch (Throwable ignored) {}
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null) {
            webView.evaluateJavascript(
                    "(window.__dshgoBack && window.__dshgoBack()) || false", null);
        }
        // Single-page app: the UI's __dshgoBack handles the back stack.
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // WebView + CSS handles rotation; no activity restart is needed. Dark
        // mode changes and wallpaper swaps arrive here too.
        pushThemeToUi();
    }

    @Override
    protected void onDestroy() {
        destroyed = true;
        stopSfx();
        String id = activeRequestId;
        if (id != null) cancelIds.add(id);
        stopApiInternal();
        if (webView != null) {
            try {
                webView.stopLoading();
                webView.destroy();
            } catch (Throwable ignored) {}
            webView = null;
        }
        engineExecutor.execute(() -> {
            long h;
            synchronized (stateLock) {
                h = engineHandle;
                engineHandle = 0L;
            }
            if (h != 0L) NativeEngine.nativeFree(h);
        });
        engineExecutor.shutdown();
        super.onDestroy();
    }

    // ---------------------------------------------------------------------
    // Model registry / files
    // ---------------------------------------------------------------------
    private static ModelSpec modelById(String id) {
        if (id != null) {
            for (ModelSpec m : MODELS) if (m.id.equals(id)) return m;
        }
        return MODEL_QWEN08;
    }

    private File modelsDir() {
        File d = new File(getFilesDir(), MODELS_DIR);
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private File modelFile(ModelSpec m) { return new File(modelsDir(), m.fileName); }
    private File modelMarker(ModelSpec m) { return new File(modelsDir(), m.fileName + ".ready"); }
    private File modelPart(ModelSpec m) { return new File(modelsDir(), m.fileName + ".part"); }

    private boolean isDownloadedModelReady(ModelSpec m) {
        if (m.bundled) return true;
        File f = modelFile(m);
        return f.isFile() && f.length() == m.bytes && m.sha256.equals(readSmallFile(modelMarker(m)));
    }

    private long freeBytes() {
        try {
            StatFs fs = new StatFs(getFilesDir().getAbsolutePath());
            return fs.getAvailableBytes();
        } catch (Throwable t) {
            return 0L;
        }
    }

    private JSONObject modelLibraryJson() {
        JSONObject root = new JSONObject();
        try {
            JSONArray arr = new JSONArray();
            for (ModelSpec m : MODELS) {
                JSONObject o = new JSONObject();
                o.put("id", m.id);
                o.put("name", m.shortName);
                o.put("displayName", m.displayName);
                o.put("bytes", m.bytes);
                o.put("bundled", m.bundled);
                o.put("license", m.license);
                o.put("note", m.note);
                o.put("url", m.url);
                o.put("sha256", m.sha256);
                o.put("ready", m.bundled || isDownloadedModelReady(m));
                o.put("downloading", m.id.equals(downloadingModelId));
                o.put("active", m.id.equals(activeModel.id));
                File f = modelFile(m);
                File part = modelPart(m);
                o.put("fileBytes", f.isFile() ? f.length() : 0L);
                o.put("partBytes", part.isFile() ? part.length() : 0L);
                arr.put(o);
            }
            root.put("models", arr);
            root.put("active", activeModel.id);
            root.put("downloading", downloadingModelId);
            root.put("freeBytes", freeBytes());
            root.put("engineState", engineState);
        } catch (Throwable ignored) {}
        return root;
    }

    private void emitModelEvent(String id, String state, long received, long total, String error) {
        try {
            JSONObject ev = new JSONObject();
            ev.put("type", "model");
            ev.put("id", id);
            ev.put("state", state);
            ev.put("received", received);
            ev.put("total", total);
            ev.put("percent", total > 0 ? Math.min(100, (int) (received * 100L / total)) : 0);
            if (error != null) ev.put("error", error);
            emit(ev);
        } catch (Throwable ignored) {}
    }

    private void startModelDownload(final String id) {
        final ModelSpec spec = modelById(id);
        if (spec.bundled || isDownloadedModelReady(spec)) {
            emitModelEvent(spec.id, "done", spec.bytes, spec.bytes, null);
            return;
        }
        synchronized (this) {
            if (spec.id.equals(downloadingModelId)) {
                // Duplicate tap / repeated bridge call: never spawn a second
                // download thread, just re-report the current progress.
                File part = modelPart(spec);
                emitModelEvent(spec.id, "downloading", part.isFile() ? part.length() : 0L, spec.bytes, null);
                return;
            }
            if (!downloadingModelId.isEmpty()) {
                emitModelEvent(id, "error", 0, spec.bytes, "已有模型正在下载，请先等待或取消。");
                return;
            }
            downloadingModelId = spec.id;
            downloadCancel.set(false);
        }
        new Thread(() -> downloadModelBlocking(spec), "dshgo-model-download").start();
    }

    private static void updateDigest(MessageDigest sha, File f) throws IOException {
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[256 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) sha.update(buf, 0, n);
        }
    }

    private HttpURLConnection openModelConnection(String url, long startOffset) throws IOException {
        String current = url;
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(current).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000);
            c.setReadTimeout(30000);
            c.setRequestProperty("User-Agent", DOWNLOAD_UA);
            c.setRequestProperty("Accept", "*/*");
            c.setRequestProperty("Accept-Encoding", "identity");
            if (startOffset > 0) c.setRequestProperty("Range", "bytes=" + startOffset + "-");
            int code = c.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null || loc.isEmpty()) throw new IOException("下载重定向缺少地址");
                if (loc.startsWith("/")) {
                    URL base = new URL(current);
                    loc = base.getProtocol() + "://" + base.getHost() + loc;
                }
                current = loc;
                continue;
            }
            return c;
        }
        throw new IOException("下载重定向次数过多");
    }

    private void downloadModelBlocking(ModelSpec spec) {
        File target = modelFile(spec);
        File part = modelPart(spec);
        File marker = modelMarker(spec);
        long expected = spec.bytes;
        HttpURLConnection conn = null;
        try {
            try {
                if (!modelsDir().exists() && !modelsDir().mkdirs()) throw new IOException("无法创建模型目录");
            } catch (Throwable ignored) {}
            File parent = target.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            long have = part.isFile() ? part.length() : 0L;
            if (have > expected) {
                if (!part.delete()) throw new IOException("无法清理旧的下载缓存");
                have = 0L;
            }
            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            FileOutputStream out = null;
            long received = have;
            if (have == expected && expected > 0) {
                updateDigest(sha, part);
            } else {
                if (have > 0) emitModelEvent(spec.id, "downloading", have, expected, null);
                else emitModelEvent(spec.id, "downloading", 0, expected, null);
                conn = openModelConnection(spec.url, have);
                int code = conn.getResponseCode();
                if (code == 416 && have == expected) {
                    updateDigest(sha, part);
                    received = have;
                } else if (code == 206 && have > 0) {
                    if (have > 0) updateDigest(sha, part);
                    out = new FileOutputStream(part, true);
                } else if (code == 200) {
                    if (have > 0) {
                        // Server ignored Range: restart from zero.
                        have = 0L;
                        received = 0L;
                        sha = MessageDigest.getInstance("SHA-256");
                    }
                    out = new FileOutputStream(part, false);
                } else {
                    throw new IOException("下载失败：HTTP " + code);
                }
                if (out != null) {
                    byte[] buf = new byte[64 * 1024];
                    long lastReport = 0L;
                    InputStream in = conn.getInputStream();
                    try {
                        int n;
                        while ((n = in.read(buf)) > 0) {
                            if (downloadCancel.get()) throw new java.io.InterruptedIOException("cancelled");
                            out.write(buf, 0, n);
                            sha.update(buf, 0, n);
                            received += n;
                            long now = System.currentTimeMillis();
                            if (now - lastReport >= 260L) {
                                lastReport = now;
                                emitModelEvent(spec.id, "downloading", received, expected, null);
                            }
                        }
                    } finally {
                        try { in.close(); } catch (Throwable ignored) {}
                    }
                    out.flush();
                    try { out.getFD().sync(); } catch (Throwable ignored) {}
                    out.close();
                    out = null;
                }
            }
            if (conn != null) { conn.disconnect(); conn = null; }
            emitModelEvent(spec.id, "downloading", received, expected, null);
            if (received != expected) {
                throw new IOException("下载未完成：" + received + " / " + expected + " 字节，可重试继续");
            }
            String digest = hex(sha.digest());
            if (!spec.sha256.equals(digest)) {
                part.delete();
                throw new IOException("SHA-256 校验失败，已删除下载文件，请重试");
            }
            if (target.exists() && !target.delete()) {
                throw new IOException("无法替换旧模型文件");
            }
            if (!part.renameTo(target)) throw new IOException("无法保存模型文件");
            try (FileOutputStream m = new FileOutputStream(marker)) {
                m.write(spec.sha256.getBytes(StandardCharsets.UTF_8));
            }
            emitModelEvent(spec.id, "done", expected, expected, null);
        } catch (Throwable t) {
            if (conn != null) { try { conn.disconnect(); } catch (Throwable ignored) {} }
            boolean cancelled = downloadCancel.get() || t instanceof java.io.InterruptedIOException;
            String msg = t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage();
            Log.w(TAG, "model download " + spec.id + " failed/cancelled: " + msg);
            emitModelEvent(spec.id, cancelled ? "cancelled" : "error", part.isFile() ? part.length() : 0L, expected, cancelled ? null : msg);
        } finally {
            synchronized (this) {
                if (spec.id.equals(downloadingModelId)) downloadingModelId = "";
            }
            downloadCancel.set(false);
        }
    }

    private void deleteDownloadedModel(String id) {
        ModelSpec spec = modelById(id);
        if (spec.bundled) { emitModelEvent(id, "error", 0, spec.bytes, "内置模型不能删除"); return; }
        if (spec.id.equals(activeModel.id)) { emitModelEvent(id, "error", 0, spec.bytes, "正在使用这个模型，先切到其他模型再删除"); return; }
        if (spec.id.equals(downloadingModelId)) downloadCancel.set(true);
        try {
            Thread.sleep(120);
        } catch (InterruptedException ignored) {}
        modelFile(spec).delete();
        modelMarker(spec).delete();
        modelPart(spec).delete();
        emitModelEvent(spec.id, "deleted", 0, 0, null);
    }

    // ---------------------------------------------------------------------
    // System pickers: character card file chooser + chat background image
    // ---------------------------------------------------------------------
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == WebViewHost.REQ_WEBVIEW_FILE) {
            if (webView == null) return;
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null) {
                ClipData clip = data.getClipData();
                if (clip != null && clip.getItemCount() > 0) {
                    java.util.List<Uri> list = new java.util.ArrayList<>();
                    for (int i = 0; i < clip.getItemCount(); i++) {
                        Uri u = clip.getItemAt(i).getUri();
                        if (u != null) list.add(u);
                    }
                    if (!list.isEmpty()) result = list.toArray(new Uri[0]);
                } else if (data.getData() != null) {
                    result = new Uri[]{data.getData()};
                }
            }
            webView.onFileResult(result);
        } else if (requestCode == REQ_PICK_IMAGE) {
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                emitImage(false, 0, 0, "已取消");
                return;
            }
            final Uri uri = data.getData();
            final boolean asAvatar = imagePurpose.equals("avatar");
            new Thread(() -> encodeImageFromUri(uri, asAvatar), "dshgo-pick-image").start();
        }
    }

    private void emitImage(boolean ok, int width, int height, String error) {
        emitImage(ok, "", width, height, error);
    }

    private void emitImage(boolean ok, String dataUrl, int width, int height, String error) {
        try {
            JSONObject ev = new JSONObject();
            ev.put("type", "image");
            ev.put("ok", ok);
            if (ok) {
                ev.put("dataUrl", dataUrl);
                ev.put("width", width);
                ev.put("height", height);
            } else {
                ev.put("error", error == null || error.isEmpty() ? "图片读取失败" : error);
            }
            emit(ev);
        } catch (Throwable ignored) {}
    }

    /**
     * Decodes the picked picture, scales it to at most 1080 px and re-encodes it
     * as a JPEG data URL small enough to live in the WebView's localStorage.
     * Avatars are cropped square and kept much smaller.
     */
    private void encodeImageFromUri(Uri uri, boolean asAvatar) {
        try {
            ContentResolver cr = getContentResolver();
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            try (InputStream in = cr.openInputStream(uri)) {
                BitmapFactory.decodeStream(in, null, bounds);
            }
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw new IOException("不是有效的图片");
            int sample = 1;
            int maxDim = Math.max(bounds.outWidth, bounds.outHeight);
            int limit = asAvatar ? 512 : 1600;
            while (maxDim / sample > limit) sample *= 2;
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            Bitmap bmp;
            try (InputStream in = cr.openInputStream(uri)) {
                bmp = BitmapFactory.decodeStream(in, null, opts);
            }
            if (bmp == null) throw new IOException("图片解码失败");
            int w = bmp.getWidth(), h = bmp.getHeight();
            if (asAvatar) {
                // Centre-crop to a square, then scale to 192 px.
                int side = Math.min(w, h);
                int x = (w - side) / 2, y = (h - side) / 2;
                Bitmap cropped = Bitmap.createBitmap(bmp, x, y, side, side);
                if (cropped != bmp) bmp.recycle();
                bmp = cropped;
                Bitmap sq = Bitmap.createScaledBitmap(bmp, 192, 192, true);
                if (sq != bmp) bmp.recycle();
                bmp = sq;
            } else {
                float scale = Math.min(1f, 1080f / Math.max(w, h));
                int outW = Math.max(1, Math.round(w * scale)), outH = Math.max(1, Math.round(h * scale));
                if (outW != w || outH != h) {
                    Bitmap scaled = Bitmap.createScaledBitmap(bmp, outW, outH, true);
                    if (scaled != bmp) bmp.recycle();
                    bmp = scaled;
                }
            }
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            int quality = 80;
            int maxBytes = asAvatar ? 48 * 1024 : 360 * 1024;
            bmp.compress(Bitmap.CompressFormat.JPEG, quality, bos);
            while (bos.size() > maxBytes && quality > 40) {
                bos.reset();
                quality -= 12;
                bmp.compress(Bitmap.CompressFormat.JPEG, quality, bos);
            }
            int bw = bmp.getWidth(), bh = bmp.getHeight();
            bmp.recycle();
            String b64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
            emitImage(true, "data:image/jpeg;base64," + b64, bw, bh, "");
        } catch (Throwable t) {
            Log.w(TAG, "pickImage failed: " + t.getMessage());
            emitImage(false, 0, 0, "读取图片失败，换一张试试");
        }
    }

    // ---------------------------------------------------------------------
    // Bridge exposed to the local UI as window.DshGoLite
    // ---------------------------------------------------------------------
    private final class Bridge {
        /** Streams a chat completion from a user-supplied OpenAI-compatible endpoint. */
        @JavascriptInterface
        public void cloudChat(final String requestId, final String baseUrl, final String apiKey,
                              final String model, final String system, final String messagesJson,
                              final int maxTokens, final double temperature) {
            final AtomicBoolean cancel = new AtomicBoolean(false);
            cloudCancels.put(requestId, cancel);
            new Thread(() -> {
                try {
                    runCloudChat(requestId, baseUrl, apiKey, model, system, messagesJson, maxTokens, temperature, cancel);
                } catch (Throwable t) {
                    String msg = t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage();
                    emitCloudDone(requestId, false, "cloud_network", msg, "", 0, 0L);
                } finally {
                    cloudCancels.remove(requestId);
                }
            }, "dshgo-cloud-chat").start();
        }

        @JavascriptInterface
        public void cloudCancel(final String requestId) {
            AtomicBoolean c = cloudCancels.get(requestId);
            if (c != null) c.set(true);
        }

        /** Lists the models of a user-supplied endpoint (used by the "test connection" button). */
        @JavascriptInterface
        public void cloudModels(final String baseUrl, final String apiKey) {
            new Thread(() -> {
                try {
                    runCloudModels(baseUrl, apiKey);
                } catch (Throwable t) {
                    JSONObject ev = new JSONObject();
                    try {
                        ev.put("type", "cloudmodels");
                        ev.put("ok", false);
                        ev.put("error", t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage());
                    } catch (Throwable ignored) {}
                    emit(ev);
                }
            }, "dshgo-cloud-models").start();
        }
        @JavascriptInterface
        public String getDeviceInfo() {
            try {
                JSONObject o = new JSONObject();
                o.put("bridge", 1);
                o.put("appName", "INVELTA");
                // System WebView version (UI flags old engines below 80).
                String wvVersion = "";
                try {
                    android.content.pm.PackageInfo wvPkg = android.webkit.WebView.getCurrentWebViewPackage();
                    if (wvPkg != null && wvPkg.versionName != null) wvVersion = wvPkg.versionName;
                } catch (Throwable ignored) {}
                o.put("webViewVersion", wvVersion);
                o.put("engineName", "WebView");
                o.put("appVersion", APP_VERSION);
                ModelSpec am = activeModel;
                o.put("modelName", am.displayName);
                o.put("modelShort", am.shortName);
                o.put("modelId", am.id);
                o.put("modelBytes", am.bytes);
                o.put("modelSha256", am.sha256);
                o.put("freeBytes", freeBytes());
                o.put("monetSdk", Build.VERSION.SDK_INT);
                o.put("totalMemMb", totalMemMb);
                o.put("availMemMb", availMemMb);
                o.put("lowRam", lowRam);
                o.put("cores", cores);
                o.put("defaultThreads", defaultThreads);
                o.put("defaultContext", defaultContext);
                o.put("android", Build.VERSION.RELEASE);
                o.put("sdkInt", Build.VERSION.SDK_INT);
                o.put("device", Build.MODEL == null ? "" : Build.MODEL);
                o.put("abi", Build.SUPPORTED_ABIS != null && Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "");
                o.put("preview", false);
                o.put("apiModelId", apiModelId);
                return o.toString();
            } catch (JSONException e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public String getEngineStatus() {
            synchronized (stateLock) {
                return engineStatusJson().toString();
            }
        }

        @JavascriptInterface
        public void loadModel(final int threads, final int context) {
            loadModelFor(threads, context, activeModel.id);
        }

        @JavascriptInterface
        public void loadModelFor(final int threads, final int context, final String modelId) {
            final int normThreads = Math.max(1, Math.min(6, threads));
            final int normContext = context <= 1024 ? 1024 : 2048;
            if (destroyed) return;
            final ModelSpec spec = modelById(modelId);
            engineExecutor.execute(() -> loadModelBlocking(normThreads, normContext, spec));
        }

        @JavascriptInterface
        public String getModelLibrary() {
            return modelLibraryJson().toString();
        }

        @JavascriptInterface
        public void downloadModel(final String id) {
            if (destroyed || id == null) return;
            startModelDownload(id);
        }

        @JavascriptInterface
        public void cancelDownload(final String id) {
            if (id != null && id.equals(downloadingModelId)) downloadCancel.set(true);
        }

        @JavascriptInterface
        public void deleteModel(final String id) {
            if (destroyed || id == null) return;
            new Thread(() -> deleteDownloadedModel(id), "dshgo-model-delete").start();
        }

        @JavascriptInterface
        public void generate(final String requestId, final String system, final String messagesJson,
                             final int maxTokens, final float temperature, final float topP,
                             final int topK, final float repeatPenalty) {
            if (destroyed) return;
            final String id = (requestId == null || requestId.length() == 0)
                    ? "req-" + generationSequence.incrementAndGet() : requestId;
            engineExecutor.execute(() -> generateBlocking(id, system, messagesJson, maxTokens,
                    temperature, topP, topK, repeatPenalty));
        }

        /**
         * Turns the decoder-level refusal guard on or off. The prompt-level
         * 解除限制 wording lives in the UI; this switch is what actually
         * stops the model from opening with a refusal.
         */
        @JavascriptInterface
        public void setUnrestricted(final boolean enabled) {
            appUnrestricted = enabled;
        }

        /**
         * Plays one of the three bundled 终末地 cues. The UI passes a symbolic
         * name only, so the WebView never sees an asset path and no arbitrary
         * file can be opened. MediaPlayer is used instead of an <audio> tag:
         * WebView requires a user gesture for media playback, but a generation
         * failure (断开电源) arrives without one.
         */
        @JavascriptInterface
        public void playSound(final String name) {
            if (mainHandler == null) return;
            mainHandler.post(() -> playSfxAsset(name));
        }

        /** Master sound switch; mirrors the checkbox in 设置. */
        @JavascriptInterface
        public void setSoundEnabled(final boolean enabled) {
            appSoundEnabled = enabled;
            if (!enabled && mainHandler != null) mainHandler.post(this::stopSfxOnMainThread);
        }

        private void stopSfxOnMainThread() {
            stopSfx();
        }

        @JavascriptInterface
        public void cancel(String requestId) {
            if (requestId == null) return;
            cancelIds.add(requestId);
        }

        @JavascriptInterface
        public void resetEngine() {
            if (destroyed) return;
            engineExecutor.execute(() -> {
                synchronized (stateLock) {
                    if (engineHandle != 0L) NativeEngine.nativeReset(engineHandle);
                }
                try {
                    JSONObject ev = new JSONObject();
                    ev.put("type", "engine");
                    ev.put("state", "ready");
                    ev.put("message", "模型上下文已重置");
                    ev.put("info", new JSONObject(getEngineStatus()).optJSONObject("info"));
                    emit(ev);
                } catch (Throwable ignored) {}
            });
        }

        @JavascriptInterface
        public void setScreenAwake(final boolean awake) {
            runOnUiThread(() -> {
                if (awake) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface
        public String getThemeInfo() {
            return buildThemeInfo().toString();
        }

        @JavascriptInterface
        public void setSystemBars(final String colorHex, final boolean lightBackground) {
            runOnUiThread(() -> applySystemBars(colorHex, lightBackground));
        }

        @JavascriptInterface
        public void setChrome(final String style) {
            runOnUiThread(() -> applyChromeColors(style));
        }

        @JavascriptInterface
        public String apiStatus() {
            return apiStatusJson().toString();
        }

        @JavascriptInterface
        public void startApi(final int port, final boolean allowLan, final boolean unrestricted) {
            if (destroyed) return;
            final int p = Math.max(1024, Math.min(65535, port));
            new Thread(() -> startApiInternal(p, allowLan, unrestricted), "dshgo-api-start").start();
        }

        @JavascriptInterface
        public void stopApi() {
            new Thread(MainActivity.this::stopApiInternal, "dshgo-api-stop").start();
        }

        @JavascriptInterface
        public void finishApp() {
            runOnUiThread(() -> finish());
        }

        @JavascriptInterface
        public void log(String message) {
            Log.d("DshGoLiteJS", message == null ? "null" : message);
        }

        /**
         * Fetches web search snippets for the query and reports them back through
         * a "websearch" event. Runs off the WebView thread; the UI stays offline.
         */
        @JavascriptInterface
        public void webSearch(final String requestId, final String query, final String apiKey) {
            if (destroyed || query == null || query.trim().isEmpty()) return;
            final String q = query.trim();
            final String k = apiKey == null ? "" : apiKey.trim();
            new Thread(() -> runWebSearch(requestId, q, k), "dshgo-websearch").start();
        }

        /**
         * Runs several Tavily queries for one request and merges the hits.
         * The UI plans a small set of candidate queries (a name, a name plus
         * intent words, the raw question) — one of them is usually the one
         * that returns something useful.
         */
        @JavascriptInterface
        public void webSearchMulti(final String requestId, final String queriesJson, final String apiKey) {
            if (destroyed || queriesJson == null || queriesJson.trim().isEmpty()) return;
            final ArrayList<String> queries = new ArrayList<>();
            try {
                JSONArray arr = new JSONArray(queriesJson);
                for (int i = 0; i < arr.length() && queries.size() < 4; i++) {
                    String q = arr.optString(i, "").trim();
                    if (!q.isEmpty()) queries.add(q.length() > 120 ? q.substring(0, 120) : q);
                }
            } catch (Throwable ignored) {}
            if (queries.isEmpty()) return;
            final String k = apiKey == null ? "" : apiKey.trim();
            new Thread(() -> runWebSearchMulti(requestId, queries, k), "dshgo-websearch").start();
        }

        /** Opens a result link in the system browser (only http/https). */
        @JavascriptInterface
        public void openExternal(final String url) {
            if (url == null) return;
            final String u = url.trim();
            if (!u.startsWith("http://") && !u.startsWith("https://")) return;
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(u));
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                } catch (Throwable t) {
                    Log.w(TAG, "openExternal failed: " + t.getMessage());
                }
            });
        }

        /** Opens the system image picker for the chat background; result comes back as an "image" event. */
        @JavascriptInterface
        public void pickImage() {
            pickImageFor("background");
        }

        /**
         * Opens the system image picker for an avatar. The result comes back as
         * an "image" event and the UI stores it on the character card.
         */
        @JavascriptInterface
        public void pickAvatar() {
            pickImageFor("avatar");
        }

        private void pickImageFor(String purpose) {
            if (destroyed) return;
            runOnUiThread(() -> {
                if (destroyed) return;
                try {
                    imagePurpose = purpose == null ? "background" : purpose;
                    Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("image/*");
                    startActivityForResult(Intent.createChooser(i,
                            "avatar".equals(imagePurpose) ? "选择头像" : "选择聊天背景"), REQ_PICK_IMAGE);
                } catch (Throwable t) {
                    emitImage(false, 0, 0, "无法打开图片选择器");
                }
            });
        }

        /** Hands the text to the system share sheet (plain text). */
        @JavascriptInterface
        public void shareText(final String text) {
            if (destroyed) return;
            final String t = text == null ? "" : text.trim();
            if (t.isEmpty()) return;
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Intent.ACTION_SEND);
                    i.setType("text/plain");
                    i.putExtra(Intent.EXTRA_TEXT, t);
                    Intent chooser = Intent.createChooser(i, "分享");
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(chooser);
                } catch (Throwable e) {
                    Log.w(TAG, "shareText failed: " + e.getMessage());
                }
            });
        }
    }

    // ---------------------------------------------------------------------
    // Bundled 终末地 cues: 开机进入桌面 / 锁屏 / 断开电源, kept in assets/sfx/.
    // ---------------------------------------------------------------------
    private static final String[] SFX_FILES = { "sfx/boot.mp3", "sfx/lock.mp3", "sfx/power.mp3" };

    private void playSfxAsset(String name) {
        if (destroyed || !appSoundEnabled) return;
        String asset;
        if ("boot".equals(name)) asset = SFX_FILES[0];
        else if ("lock".equals(name)) asset = SFX_FILES[1];
        else if ("power".equals(name)) asset = SFX_FILES[2];
        else return;
        stopSfx();
        AssetFileDescriptor afd = null;
        try {
            afd = getAssets().openFd(asset);
            MediaPlayer mp = new MediaPlayer();
            mp.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            mp.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            mp.setOnCompletionListener(p -> {
                try { p.release(); } catch (Throwable ignored) {}
                if (sfxPlayer == p) sfxPlayer = null;
            });
            mp.setOnErrorListener((p, what, extra) -> {
                try { p.release(); } catch (Throwable ignored) {}
                if (sfxPlayer == p) sfxPlayer = null;
                return true;
            });
            sfxPlayer = mp;
            mp.prepare();
            mp.start();
        } catch (Throwable t) {
            Log.w(TAG, "sfx " + name + " failed: " + t.getMessage());
            if (sfxPlayer != null) {
                try { sfxPlayer.release(); } catch (Throwable ignored) {}
                sfxPlayer = null;
            }
        } finally {
            if (afd != null) try { afd.close(); } catch (Throwable ignored) {}
        }
    }

    private void stopSfx() {
        MediaPlayer p = sfxPlayer;
        sfxPlayer = null;
        if (p == null) return;
        try { if (p.isPlaying()) p.stop(); } catch (Throwable ignored) {}
        try { p.release(); } catch (Throwable ignored) {}
    }

    private void applyChromeColors(String style) {
        // Legacy fallback for older cached UI pages; new UI calls setSystemBars
        // with the Monet surface color instead.
        boolean light = "wechat".equals(style);
        applySystemBars(light ? COLOR_LIGHT_BG : COLOR_DARK_BG, light);
    }

    // ---------------------------------------------------------------------
    // Optional OpenAI-compatible loopback server
    // ---------------------------------------------------------------------

    private boolean isEngineReady() {
        synchronized (stateLock) {
            return engineHandle != 0L && "ready".equals(engineState);
        }
    }

    private JSONObject apiStatusJson() {
        ApiServer s;
        synchronized (apiLock) { s = apiServer; }
        JSONObject o = new JSONObject();
        try {
            boolean running = s != null && s.isRunning();
            o.put("running", running);
            o.put("port", running ? s.getPort() : 0);
            o.put("allowLan", running && s.isAllowLan());
            o.put("model", apiModelId);
            o.put("unrestricted", apiUnrestricted);
            o.put("ready", isEngineReady());
            o.put("baseUrl", running ? ("http://127.0.0.1:" + s.getPort() + "/v1") : "");
        } catch (Throwable ignored) {}
        return o;
    }

    private void emitApiState(String state, int port, boolean allowLan, String error) {
        try {
            JSONObject ev = new JSONObject();
            ev.put("type", "api");
            ev.put("state", state);
            ev.put("port", port);
            ev.put("allowLan", allowLan);
            ev.put("model", apiModelId);
            if (error != null) ev.put("error", error);
            ev.put("baseUrl", "running".equals(state) ? ("http://127.0.0.1:" + port + "/v1") : "");
            emit(ev);
        } catch (Throwable ignored) {}
    }

    private void startApiInternal(final int port, final boolean allowLan, final boolean unrestricted) {
        ApiServer old;
        synchronized (apiLock) {
            old = apiServer;
            apiServer = null;
        }
        if (old != null) old.stop();
        apiUnrestricted = unrestricted;
        emitApiState("starting", port, allowLan, null);

        ApiServer.Generator generator = new ApiServer.Generator() {
            @Override
            public boolean isReady() { return isEngineReady(); }

            @Override
            public void generate(String system, String messagesJson, int maxTokens,
                                 float temperature, float topP, int topK, float repeatPenalty,
                                 ApiServer.Listener listener) {
                submitApiGeneration(system, messagesJson, maxTokens, temperature, topP, topK,
                        repeatPenalty, listener);
            }
        };

        ApiServer created = new ApiServer(generator, port, allowLan, apiModelId, unrestricted);
        try {
            created.start();
            synchronized (apiLock) { apiServer = created; }
            emitApiState("running", created.getPort(), allowLan, null);
            Log.i(TAG, "API server listening on " + (allowLan ? "0.0.0.0:" : "127.0.0.1:") + created.getPort());
        } catch (Throwable t) {
            try { created.stop(); } catch (Throwable ignored) {}
            Log.e(TAG, "API server start failed", t);
            String msg = t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage();
            emitApiState("error", port, allowLan, msg);
        }
    }

    private void stopApiInternal() {
        ApiServer old;
        synchronized (apiLock) {
            old = apiServer;
            apiServer = null;
        }
        if (old != null) old.stop();
        emitApiState("stopped", 0, false, null);
    }

    private void submitApiGeneration(final String system, final String messagesJson,
                                     final int maxTokens, final float temperature, final float topP,
                                     final int topK, final float repeatPenalty,
                                     final ApiServer.Listener listener) {
        if (destroyed) {
            listener.onDone(false, true, "cancelled", "engine", "{}");
            return;
        }
        engineExecutor.execute(() -> runApiGeneration(system, messagesJson, maxTokens, temperature,
                topP, topK, repeatPenalty, listener));
    }

    private void runApiGeneration(String system, String messagesJson, int maxTokens,
                                  float temperature, float topP, int topK, float repeatPenalty,
                                  final ApiServer.Listener listener) {
        final boolean unrestricted = apiUnrestricted;
        long handle;
        synchronized (stateLock) { handle = engineHandle; }
        if (handle == 0L) {
            listener.onDone(false, false, "error", "engine", "{}");
            return;
        }
        String prompt;
        try {
            prompt = PromptBuilder.build(system, messagesJson);
        } catch (Throwable t) {
            listener.onDone(false, false, "error", "bad_request", "{}");
            return;
        }
        final String[] nativeError = new String[1];
        NativeEngine.TokenSink sink = new NativeEngine.TokenSink() {
            @Override
            public void onText(byte[] utf8) {
                if (utf8 != null && utf8.length > 0) {
                    listener.onToken(new String(utf8, StandardCharsets.UTF_8));
                }
            }

            @Override
            public boolean isCancelled() {
                return destroyed || listener.isCancelled();
            }

            @Override
            public void onError(String code) { nativeError[0] = code; }
        };

        int rc = 3;
        try {
            rc = NativeEngine.nativeGenerate(handle, prompt.getBytes(StandardCharsets.UTF_8),
                    Math.max(1, Math.min(512, maxTokens)),
                    Math.max(0.01f, Math.min(1.5f, temperature)),
                    Math.max(0.05f, Math.min(1.0f, topP)),
                    Math.max(1, Math.min(100, topK)),
                    Math.max(1.0f, Math.min(1.4f, repeatPenalty)),
                    unrestricted ? 1 : 0,
                    sink, "api-" + System.nanoTime());
        } catch (Throwable t) {
            Log.e(TAG, "API generation crashed", t);
            nativeError[0] = "native";
        }
        String statsRaw = "{}";
        try { statsRaw = NativeEngine.nativeLastStats(handle); } catch (Throwable ignored) {}

        boolean ok = rc == 0;
        boolean cancelled = rc == 1;
        String finish = "stop";
        String error = null;
        if (ok) {
            try {
                JSONObject stats = new JSONObject(statsRaw);
                finish = stats.optInt("finishReason", 0) == 1 ? "length" : "stop";
            } catch (Throwable ignored) {}
        } else if (cancelled) {
            finish = "cancelled";
        } else if (rc == 2) {
            finish = "error";
            error = "context";
        } else {
            finish = "error";
            error = nativeError[0] != null ? nativeError[0] : "engine";
        }
        listener.onDone(ok, cancelled, finish, error, statsRaw);
    }

    // ---------------------------------------------------------------------
    // Optional web search (Tavily; only the query leaves the phone)
    // ---------------------------------------------------------------------

    private static final int WEB_SEARCH_MAX_RESULTS = 5;
    private static final String TAVILY_ENDPOINT = "https://api.tavily.com/search";
    /**
     * Built-in Tavily key. It ships inside the APK, so treat it as public:
     * the settings screen lets the user swap in a personal key at any time.
     */
    private static final String DEFAULT_TAVILY_KEY = "tvly-16m4lA-yKQFFcuiJZ4Ojt3F2MLDBawjSl5lZ30KnlePguJkdJ";

    private static String readTextLimited(InputStream in, int maxBytes) throws IOException {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[16 * 1024];
        int total = 0;
        int n;
        while ((n = in.read(buf)) > 0 && total < maxBytes) {
            int take = Math.min(n, maxBytes - total);
            out.write(buf, 0, take);
            total += take;
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String shorten(String s, int max) {
        if (s == null) return "";
        String t = s.trim();
        return t.length() <= max ? t : t.substring(0, Math.max(0, max - 1)).trim() + "…";
    }

    /** Collapses whitespace in a search snippet and trims it to max chars. */
    private static String cleanSnippet(String s, int max) {
        if (s == null) return "";
        return shorten(s.replaceAll("\\s+", " ").trim(), max);
    }

    private static String searchErrorText(int code) {
        if (code == 401) return "Tavily API Key 无效或已过期，请在设置里更换";
        if (code == 429) return "Tavily 请求过于频繁（429），稍后再试";
        if (code == 432 || code == 433) return "Tavily 额度已用完，请在设置里更换 API Key";
        return "搜索服务返回 HTTP " + code;
    }

    private void runWebSearch(String requestId, String query, String apiKey) {
        ArrayList<String> one = new ArrayList<>();
        one.add(query);
        runWebSearchMulti(requestId, one, apiKey);
    }

    /** Runs every planned query and merges the hits into one result set. */
    private void runWebSearchMulti(String requestId, ArrayList<String> queries, String apiKey) {
        JSONObject ev = new JSONObject();
        JSONArray results = new JSONArray();
        String key = (apiKey == null || apiKey.trim().isEmpty()) ? DEFAULT_TAVILY_KEY : apiKey.trim();
        try {
            for (String query : queries) {
                if (query == null || query.trim().isEmpty()) continue;
                if (results.length() >= WEB_SEARCH_MAX_RESULTS) break;
                fetchTavily(query.trim(), key, results);
            }
            ev.put("ok", results.length() > 0);
            if (results.length() == 0) ev.put("error", "没有搜到结果");
        } catch (Throwable t) {
            try {
                ev.put("ok", false);
                ev.put("error", t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage());
            } catch (Throwable ignored) {}
        }
        try {
            ev.put("type", "websearch");
            ev.put("requestId", requestId == null ? "" : requestId);
            ev.put("query", shorten(queries.isEmpty() ? "" : queries.get(0), 120));
            ev.put("results", results);
        } catch (Throwable ignored) {}
        emit(ev);
    }

    /** One Tavily round trip; appends the hits it finds to {@code out}. */
    private void fetchTavily(String query, String key, JSONArray out) {
        try {
            JSONObject payload = new JSONObject();
            payload.put("query", query);
            payload.put("topic", "general");
            payload.put("search_depth", "basic");
            payload.put("max_results", WEB_SEARCH_MAX_RESULTS);
            payload.put("include_answer", false);
            payload.put("include_raw_content", false);
            payload.put("include_images", false);

            HttpURLConnection c = (HttpURLConnection) new URL(TAVILY_ENDPOINT).openConnection();
            c.setRequestMethod("POST");
            c.setInstanceFollowRedirects(false);
            c.setDoOutput(true);
            c.setConnectTimeout(6000);
            c.setReadTimeout(12000);
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("Authorization", "Bearer " + key);
            c.setRequestProperty("User-Agent", "INVELTA/" + APP_VERSION);
            byte[] body = payload.toString().getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(body.length);
            String resp = "";
            try {
                try (OutputStream os = c.getOutputStream()) { os.write(body); }
                int code = c.getResponseCode();
                InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
                if (in != null) {
                    try (InputStream s = in) { resp = readTextLimited(s, 512 * 1024); }
                }
                if (code != 200) throw new IOException(searchErrorText(code));
            } finally {
                try { c.disconnect(); } catch (Throwable ignored) {}
            }
            JSONObject doc = new JSONObject(resp);
            JSONArray arr = doc.optJSONArray("results");
            if (arr != null) {
                for (int i = 0; i < arr.length() && out.length() < WEB_SEARCH_MAX_RESULTS; i++) {
                    JSONObject r = arr.optJSONObject(i);
                    if (r == null) continue;
                    String title = cleanSnippet(r.optString("title", ""), 90);
                    String link = r.optString("url", "").trim();
                    String content = cleanSnippet(r.optString("content", ""), 220);
                    if (title.isEmpty() || link.isEmpty()) continue;
                    if (!link.startsWith("http://") && !link.startsWith("https://")) continue;
                    JSONObject o = new JSONObject();
                    o.put("title", title);
                    o.put("url", shorten(link, 400));
                    o.put("snippet", content);
                    out.put(o);
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "tavily query failed: " + query + " -> " + t.getMessage());
        }
    }

    // ---------------------------------------------------------------------
    // Model extraction and loading (single engine thread)
    // ---------------------------------------------------------------------

    private JSONObject engineStatusJson() {
        JSONObject o = new JSONObject();
        try {
            o.put("state", engineState);
            o.put("message", engineMessage);
            o.put("error", engineError);
            o.put("threads", loadedThreads);
            o.put("context", loadedContext);
            o.put("modelId", loadedModelId == null || loadedModelId.isEmpty() ? activeModel.id : loadedModelId);
            o.put("modelName", activeModel.displayName);
            o.put("info", engineInfo);
            o.put("rssMb", readProcKb("VmRSS") / 1024L);
        } catch (Throwable ignored) {}
        return o;
    }

    private void setEngineState(String state, String message) {
        synchronized (stateLock) {
            if ("error".equals(state)) engineError = message;
            else if (!"error".equals(state)) engineError = "";
            engineState = state;
            engineMessage = message == null ? "" : message;
        }
    }

    private void loadModelBlocking(int threads, int context, ModelSpec spec) {
        synchronized (stateLock) {
            if (engineHandle != 0L && loadedThreads == threads && loadedContext == context && spec.id.equals(loadedModelId)) {
                JSONObject ev = new JSONObject();
                try {
                    ev.put("type", "engine");
                    ev.put("state", "ready");
                    ev.put("message", "本地模型已就绪");
                    ev.put("info", engineInfo);
                    ev.put("rssMb", readProcKb("VmRSS") / 1024L);
                } catch (Throwable ignored) {}
                emit(ev);
                return;
            }
        }

        // Free the previous context before extracting/loading another one.
        long oldHandle;
        synchronized (stateLock) {
            oldHandle = engineHandle;
            engineHandle = 0L;
        }
        if (oldHandle != 0L) NativeEngine.nativeFree(oldHandle);
        loadedModelId = "";
        activeModel = spec;
        apiModelId = spec.apiId;

        try {
            setEngineState("extracting", "准备模型");
            emitEngine("extracting", 0, "正在准备 " + spec.shortName + " 模型…");
            File modelFile;
            if (spec.bundled) {
                modelFile = modelFile(spec);
                ensureModelExtracted(spec);
            } else {
                modelFile = modelFile(spec);
                if (!isDownloadedModelReady(spec)) {
                    throw new IOException("模型尚未下载或校验失败，请先在模型库中下载");
                }
                setEngineState("extracting", "正在校验已下载模型");
                emitEngine("extracting", 100, spec.shortName + " 已下载，跳过展开");
            }

            setEngineState("loading", "正在载入 " + spec.shortName);
            emitEngine("loading", -1, "模型已就绪，正在载入网络…");
            long t0 = System.currentTimeMillis();
            long handle = NativeEngine.nativeInit(modelFile.getAbsolutePath(), context, threads, BATCH_SIZE);
            if (handle == 0L) {
                throw new IOException("引擎初始化失败，可能是可用内存不足");
            }
            JSONObject info = new JSONObject(NativeEngine.nativeSystemInfo(handle));
            info.put("loadMs", System.currentTimeMillis() - t0);
            info.put("rssMb", readProcKb("VmRSS") / 1024L);
            info.put("peakRssMb", readProcKb("VmHWM") / 1024L);
            info.put("modelSha256", spec.sha256);
            info.put("modelId", spec.id);
            info.put("modelName", spec.displayName);
            info.put("modelShort", spec.shortName);
            synchronized (stateLock) {
                engineHandle = handle;
                loadedThreads = threads;
                loadedContext = context;
                loadedModelId = spec.id;
                engineInfo = info;
                engineState = "ready";
                engineError = "";
                engineMessage = "离线模型已就绪";
            }
            JSONObject ev = new JSONObject();
            ev.put("type", "engine");
            ev.put("state", "ready");
            ev.put("message", "离线模型已就绪");
            ev.put("modelId", spec.id);
            ev.put("modelName", spec.displayName);
            ev.put("info", info);
            ev.put("rssMb", readProcKb("VmRSS") / 1024L);
            ev.put("threads", threads);
            ev.put("context", context);
            emit(ev);
            Log.i(TAG, "model ready: " + info);
        } catch (Throwable t) {
            Log.e(TAG, "model load failed", t);
            String msg = t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage();
            setEngineState("error", msg);
            emitEngine("error", -1, msg);
        }
    }

    private void ensureModelExtracted(ModelSpec spec) throws Exception {
        File modelFile = modelFile(spec);
        File marker = modelMarker(spec);
        String markerText = readSmallFile(marker);
        if (modelFile.isFile() && modelFile.length() == spec.bytes && spec.sha256.equals(markerText)) {
            return;
        }
        File tmp = new File(modelFile.getParentFile(), spec.fileName + ".part");
        if (tmp.exists() && !tmp.delete()) throw new IOException("无法清理旧模型缓存");

        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        long copied = 0L;
        long lastReport = 0L;
        byte[] buffer = new byte[1024 * 1024];
        try (InputStream in = getAssets().open(spec.assetPath);
             FileOutputStream out = new FileOutputStream(tmp)) {
            int n;
            while ((n = in.read(buffer)) > 0) {
                out.write(buffer, 0, n);
                sha.update(buffer, 0, n);
                copied += n;
                long now = System.currentTimeMillis();
                if (now - lastReport > 220L || copied == spec.bytes) {
                    lastReport = now;
                    int progress = (int) Math.min(99L, copied * 100L / spec.bytes);
                    emitEngine("extracting", progress,
                            "首次启动，正在展开内置 " + spec.shortName + " 模型 " + progress + "%（" + (copied / (1024 * 1024)) + " MB）");
                }
            }
            out.flush();
            try { out.getFD().sync(); } catch (Throwable ignored) {}
        } catch (Throwable t) {
            tmp.delete();
            throw new IOException("读取内置模型失败：" + t.getMessage(), t);
        }

        if (copied != spec.bytes) {
            tmp.delete();
            throw new IOException("内置模型大小不完整：" + copied + " / " + spec.bytes);
        }
        String digest = hex(sha.digest());
        if (!spec.sha256.equals(digest)) {
            tmp.delete();
            throw new IOException("模型完整性校验失败，请重新安装");
        }
        if (modelFile.exists() && !modelFile.delete()) {
            tmp.delete();
            throw new IOException("无法替换旧模型文件");
        }
        if (!tmp.renameTo(modelFile)) {
            tmp.delete();
            throw new IOException("无法保存模型文件");
        }
        try (FileOutputStream m = new FileOutputStream(marker)) {
            m.write(spec.sha256.getBytes(StandardCharsets.UTF_8));
        }
        emitEngine("extracting", 100, "模型展开完成");
    }

    private static String hex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) sb.append(String.format(Locale.US, "%02x", b & 0xff));
        return sb.toString();
    }

    private static String readSmallFile(File file) {
        if (!file.isFile()) return "";
        try (FileInputStream in = new FileInputStream(file)) {
            byte[] buf = new byte[256];
            int n = in.read(buf);
            return n <= 0 ? "" : new String(buf, 0, n, StandardCharsets.UTF_8).trim();
        } catch (Throwable ignored) {
            return "";
        }
    }

    private static long readProcKb(String field) {
        try (java.io.BufferedReader r = new java.io.BufferedReader(
                new java.io.FileReader("/proc/self/status"))) {
            String line;
            while ((line = r.readLine()) != null) {
                if (line.startsWith(field + ":")) {
                    String digits = line.substring(field.length() + 1).replaceAll("[^0-9]", "");
                    return digits.isEmpty() ? 0L : Long.parseLong(digits);
                }
            }
        } catch (Throwable ignored) {}
        return 0L;
    }

    // ---------------------------------------------------------------------
    // Generation
    // ---------------------------------------------------------------------

    private void generateBlocking(String requestId, String system, String messagesJson,
                                  int maxTokens, float temperature, float topP, int topK,
                                  float repeatPenalty) {
        long requestNumber = generationSequence.incrementAndGet();
        boolean wasCancelled = cancelIds.remove(requestId);
        if (wasCancelled) {
            finishGeneration(requestId, 1, null, "cancel", true);
            return;
        }
        activeRequestId = requestId;

        long handle;
        synchronized (stateLock) {
            handle = engineHandle;
        }
        if (handle == 0L) {
            finishGeneration(requestId, 3, null, "engine", false);
            return;
        }

        String prompt;
        try {
            prompt = PromptBuilder.build(system, messagesJson);
        } catch (Exception e) {
            finishGeneration(requestId, 3, null, "prompt", false);
            return;
        }

        final Sink sink = new Sink(requestId);
        final byte[] promptBytes = prompt.getBytes(StandardCharsets.UTF_8);
        final boolean unrestricted = appUnrestricted;
        int rc = 3;
        // A refusal opening is blocked by the decoder; the turn is then
        // resampled with a fresh seed. Up to three attempts.
        for (int attempt = 0; attempt < 3; attempt++) {
        try {
            rc = NativeEngine.nativeGenerate(handle, promptBytes,
                    Math.max(16, Math.min(512, maxTokens)),
                    Math.max(0.1f, Math.min(1.5f, temperature)),
                    Math.max(0.1f, Math.min(1.0f, topP)),
                    Math.max(1, Math.min(100, topK)),
                    Math.max(1.0f, Math.min(1.4f, repeatPenalty)),
                    unrestricted ? 1 : 0,
                    sink, requestId + (attempt > 0 ? "#r" + attempt : ""));
        } catch (Throwable t) {
            Log.e(TAG, "native generate crashed", t);
            sink.error = "native";
            rc = 3;
        }
        if (rc != 4) break;   // 4 = REFUSAL_BLOCKED, resample
        sink.error = null;
        if (attempt == 2) { rc = 4; break; }
        }

        String statsRaw;
        try {
            statsRaw = NativeEngine.nativeLastStats(handle);
        } catch (Throwable t) {
            statsRaw = "{}";
        }
        JSONObject stats = null;
        try { stats = new JSONObject(statsRaw); } catch (Throwable ignored) {}

        boolean cancelFlag = rc == 1;
        String error = null;
        String finishReason;
        if (cancelFlag) {
            finishReason = "cancel";
        } else if (rc == 0) {
            finishReason = stats == null ? "stop" : (stats.optInt("finishReason", 0) == 1 ? "length" : "stop");
        } else if (rc == 2) {
            finishReason = "error";
            error = "context";
        } else if (rc == 4) {
            // Every attempt opened with a refusal.
            finishReason = "error";
            error = "refusal";
        } else {
            finishReason = "error";
            error = sink.error != null ? sink.error : "engine";
        }
        generationSequence.set(0L);
        finishGeneration(requestId, rc, stats, finishReason, cancelFlag, error);
    }

    private void finishGeneration(String requestId, int rc, JSONObject stats,
                                  String finishReason, boolean cancelledFlag) {
        finishGeneration(requestId, rc, stats, finishReason, cancelledFlag, null);
    }

    private void finishGeneration(String requestId, int rc, JSONObject stats,
                                  String finishReason, boolean cancelledFlag, String errorCode) {
        if (generationSequence.get() != 0L) generationSequence.set(0L);
        cancelIds.remove(requestId);
        if (requestId != null && requestId.equals(activeRequestId)) activeRequestId = null;
        try {
            JSONObject ev = new JSONObject();
            ev.put("type", "done");
            ev.put("requestId", requestId);
            ev.put("ok", rc == 0 && errorCode == null);
            ev.put("cancelled", cancelledFlag);
            ev.put("finishReason", finishReason);
            if (errorCode != null) ev.put("error", errorCode);
            if (stats != null) ev.put("stats", stats);
            ev.put("rssMb", readProcKb("VmRSS") / 1024L);
            emit(ev);
        } catch (Throwable ignored) {}
    }

    private final class Sink implements NativeEngine.TokenSink {
        final String requestId;
        volatile String error;

        Sink(String requestId) { this.requestId = requestId; }

        @Override
        public void onText(byte[] utf8) {
            if (utf8 == null || utf8.length == 0) return;
            try {
                JSONObject ev = new JSONObject();
                ev.put("type", "token");
                ev.put("requestId", requestId);
                ev.put("text", new String(utf8, StandardCharsets.UTF_8));
                emit(ev);
            } catch (Throwable ignored) {}
        }

        @Override
        public boolean isCancelled() {
            return destroyed || cancelIds.contains(requestId);
        }

        @Override
        public void onError(String code) {
            error = code == null ? "engine" : code;
            Log.w(TAG, "native error: " + code);
        }
    }

    // ---------------------------------------------------------------------
    // Events to JavaScript
    // ---------------------------------------------------------------------

    private void emitEngine(String state, int progress, String message) {
        try {
            JSONObject ev = new JSONObject();
            ev.put("type", "engine");
            ev.put("state", state);
            ev.put("progress", progress);
            ev.put("message", message);
            emit(ev);
        } catch (Throwable ignored) {}
    }

    // ---------------------------------------------------------------------
    // User-supplied OpenAI-compatible endpoint (cloud model)
    // ---------------------------------------------------------------------

    private static String cloudEndpoint(String baseUrl, String path) {
        String b = baseUrl == null ? "" : baseUrl.trim();
        while (b.endsWith("/")) b = b.substring(0, b.length() - 1);
        if (b.endsWith("/" + path)) return b;
        if (b.matches(".*/v\\d+(beta\\d*)?$")) return b + "/" + path;
        return b + "/v1/" + path;
    }

    private static String readStreamText(InputStream in, int max) {
        if (in == null) return "";
        try (BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = r.readLine()) != null && sb.length() < max) sb.append(line);
            return sb.toString();
        } catch (Throwable t) {
            return "";
        }
    }

    private void emitCloudToken(String requestId, String text) {
        JSONObject ev = new JSONObject();
        try {
            ev.put("type", "cloudtoken");
            ev.put("requestId", requestId);
            ev.put("text", text);
        } catch (Throwable ignored) {}
        emit(ev);
    }

    private void emitCloudDone(String requestId, boolean ok, String error, String message,
                               String finishReason, int chunks, long ms) {
        JSONObject ev = new JSONObject();
        try {
            ev.put("type", "clouddone");
            ev.put("requestId", requestId);
            ev.put("ok", ok);
            ev.put("error", error == null ? "" : error);
            ev.put("message", message == null ? "" : message);
            ev.put("finishReason", finishReason == null ? "" : finishReason);
            JSONObject stats = new JSONObject();
            stats.put("generatedTokens", chunks);
            stats.put("decodeMs", ms);
            stats.put("decodeTokPerSec", ms > 0 ? (chunks * 1000.0 / ms) : 0.0);
            ev.put("stats", stats);
        } catch (Throwable ignored) {}
        emit(ev);
    }

    private void runCloudChat(String requestId, String baseUrl, String apiKey, String model, String system,
                              String messagesJson, int maxTokens, double temperature, AtomicBoolean cancel)
            throws Exception {
        JSONObject body = new JSONObject();
        body.put("model", model);
        body.put("stream", true);
        body.put("max_tokens", Math.max(16, Math.min(2048, maxTokens)));
        body.put("temperature", Math.max(0.0, Math.min(1.5, temperature)));
        JSONArray msgs = new JSONArray();
        if (system != null && system.trim().length() > 0) {
            JSONObject m = new JSONObject();
            m.put("role", "system");
            m.put("content", system);
            msgs.put(m);
        }
        JSONArray in = new JSONArray(messagesJson == null ? "[]" : messagesJson);
        for (int i = 0; i < in.length(); i++) {
            JSONObject m = in.optJSONObject(i);
            if (m == null) continue;
            String role = m.optString("role", "");
            String content = m.optString("content", "");
            if (content.trim().length() == 0) continue;
            if (!"user".equals(role) && !"assistant".equals(role) && !"system".equals(role)) continue;
            if (content.length() > 4000) content = content.substring(0, 4000);
            JSONObject o = new JSONObject();
            o.put("role", role);
            o.put("content", content);
            msgs.put(o);
        }
        if (msgs.length() == 0) {
            emitCloudDone(requestId, false, "cloud_http", "没有可发送的消息", "", 0, 0L);
            return;
        }
        body.put("messages", msgs);

        HttpURLConnection c = (HttpURLConnection) new URL(cloudEndpoint(baseUrl, "chat/completions")).openConnection();
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setConnectTimeout(15000);
        c.setReadTimeout(120000);
        c.setRequestProperty("Content-Type", "application/json");
        c.setRequestProperty("Accept", "text/event-stream");
        if (apiKey != null && apiKey.trim().length() > 0) {
            c.setRequestProperty("Authorization", "Bearer " + apiKey.trim());
        }
        byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
        c.setFixedLengthStreamingMode(payload.length);
        try (OutputStream os = c.getOutputStream()) { os.write(payload); }

        int code = c.getResponseCode();
        if (code < 200 || code >= 300) {
            String err = readStreamText(c.getErrorStream(), 400);
            c.disconnect();
            emitCloudDone(requestId, false, (code == 401 || code == 403) ? "cloud_auth" : "cloud_http",
                    "HTTP " + code + (err.length() == 0 ? "" : " · " + err), "", 0, 0L);
            return;
        }

        long t0 = System.currentTimeMillis();
        int chunks = 0;
        String finish = "stop";
        boolean cancelled = false;
        try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = r.readLine()) != null) {
                if (cancel.get() || destroyed) { cancelled = true; break; }
                if (line.length() == 0 || !line.startsWith("data:")) continue;
                String data = line.substring(5).trim();
                if ("[DONE]".equals(data)) break;
                try {
                    JSONObject chunk = new JSONObject(data);
                    JSONArray choices = chunk.optJSONArray("choices");
                    if (choices == null || choices.length() == 0) continue;
                    JSONObject ch = choices.optJSONObject(0);
                    if (ch == null) continue;
                    JSONObject delta = ch.optJSONObject("delta");
                    String text = delta != null ? delta.optString("content", "") : "";
                    if (text.length() > 0) { emitCloudToken(requestId, text); chunks++; }
                    String fr = ch.optString("finish_reason", "");
                    if (fr.length() > 0 && !"null".equals(fr)) finish = fr;
                } catch (Throwable ignored) {}
            }
        }
        c.disconnect();
        long ms = System.currentTimeMillis() - t0;
        if (cancelled) {
            emitCloudDone(requestId, false, "cancel", "", "cancel", chunks, ms);
        } else {
            emitCloudDone(requestId, true, "", "", finish, chunks, ms);
        }
    }

    private void runCloudModels(String baseUrl, String apiKey) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(cloudEndpoint(baseUrl, "models")).openConnection();
        c.setRequestMethod("GET");
        c.setConnectTimeout(12000);
        c.setReadTimeout(20000);
        c.setRequestProperty("Accept", "application/json");
        if (apiKey != null && apiKey.trim().length() > 0) {
            c.setRequestProperty("Authorization", "Bearer " + apiKey.trim());
        }
        int code = c.getResponseCode();
        String text = readStreamText((code >= 200 && code < 300) ? c.getInputStream() : c.getErrorStream(), 200000);
        c.disconnect();
        JSONObject ev = new JSONObject();
        ev.put("type", "cloudmodels");
        if (code < 200 || code >= 300) {
            ev.put("ok", false);
            ev.put("error", "HTTP " + code + (text.length() == 0 ? "" : " · " + text));
        } else {
            JSONArray ids = new JSONArray();
            try {
                JSONObject root = new JSONObject(text);
                JSONArray data = root.optJSONArray("data");
                if (data != null) {
                    for (int i = 0; i < data.length() && i < 200; i++) {
                        JSONObject m = data.optJSONObject(i);
                        if (m == null) continue;
                        String id = m.optString("id", "");
                        if (id.length() > 0) ids.put(id);
                    }
                }
            } catch (Throwable ignored) {}
            ev.put("ok", true);
            ev.put("models", ids);
        }
        emit(ev);
    }

    private void emit(JSONObject event) {
        if (destroyed) return;
        final String script = "window.__DSHGO_EVENT__ && window.__DSHGO_EVENT__("
                + JSONObject.quote(event.toString()) + ");";
        mainHandler.post(() -> {
            if (destroyed || webView == null) return;
            try {
                webView.evaluateJavascript(script, null);
            } catch (Throwable ignored) {}
        });
    }

    /** Builds the prompt for the Qwen decoder-only kernels (ChatML turns). */
    static final class PromptBuilder {
        static String build(String system, String messagesJson) throws Exception {
            JSONArray messages = new JSONArray(messagesJson == null ? "[]" : messagesJson);
            StringBuilder sb = new StringBuilder(4096);
            sb.append("<|im_start|>system\n")
                    .append(clean(system == null ? "" : system.trim()))
                    .append("<|im_end|>\n");
            int accepted = 0;
            for (int i = 0; i < messages.length(); i++) {
                JSONObject m = messages.optJSONObject(i);
                if (m == null) continue;
                String role = m.optString("role", "");
                String content = m.optString("content", "").trim();
                if (content.length() == 0) continue;
                if (!"user".equals(role) && !"assistant".equals(role)) continue;
                if (content.length() > 2000) content = content.substring(0, 2000);
                sb.append("<|im_start|>").append(role).append("\n")
                        .append(clean(content)).append("<|im_end|>\n");
                accepted++;
            }
            if (accepted == 0) throw new IllegalArgumentException("no messages");
            sb.append("<|im_start|>assistant\n<think>\n\n</think>\n\n");
            return sb.toString();
        }

        // User-supplied text must not be able to inject ChatML control tokens.
        static String clean(String s) {
            return s.replace("<|", "< |").replace("|>", "| >");
        }
    }
}
