package com.dshgo.lite;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.Locale;

/**
 * System-WebView-backed UI surface: the page talks to the native side through
 * addJavascriptInterface(..., "DshGoLite") and native events arrive through
 * evaluateJavascript(), exactly like the pre-2.0 shell.
 */
final class WebViewHost {
    static final int REQ_WEBVIEW_FILE = 4110;

    /** Host asks the Activity to launch the system file picker for a file input. */
    interface FilePicker {
        void open(int requestCode);
    }

    private final WebView view;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final FilePicker filePicker;
    private volatile boolean destroyed = false;
    private ValueCallback<Uri[]> pendingFileCallback = null;

    WebViewHost(Context context, Object bridge, FilePicker filePicker, int backgroundColor) {
        this.filePicker = filePicker;
        WebView wv = new WebView(context);
        WebSettings ws = wv.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setAllowFileAccess(true);
        ws.setAllowContentAccess(true);
        ws.setSupportZoom(false);
        ws.setBuiltInZoomControls(false);
        ws.setDisplayZoomControls(false);
        ws.setMediaPlaybackRequiresUserGesture(true);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        wv.setBackgroundColor(backgroundColor);
        wv.setOverScrollMode(View.OVER_SCROLL_NEVER);
        wv.setVerticalScrollBarEnabled(false);
        wv.setHorizontalScrollBarEnabled(false);
        wv.setWebViewClient(new LocalClient());
        wv.setWebChromeClient(new PickerClient());
        wv.addJavascriptInterface(bridge, "DshGoLite");
        this.view = wv;
    }

    View getView() { return view; }

    void setBackgroundColor(int color) {
        main.post(() -> { if (!destroyed) view.setBackgroundColor(color); });
    }

    void loadUrl(String url) {
        view.loadUrl(url);
    }

    void evaluateJavascript(final String script, Object unused) {
        if (destroyed || script == null) return;
        main.post(() -> {
            if (destroyed) return;
            try { view.evaluateJavascript(script, null); } catch (Throwable ignored) {}
        });
    }

    void onResume() {
        try { view.onResume(); } catch (Throwable ignored) {}
    }

    void onPause() {
        try { view.onPause(); } catch (Throwable ignored) {}
    }

    void stopLoading() {
        try { view.stopLoading(); } catch (Throwable ignored) {}
    }

    /** Called by the Activity when the system file picker returns. */
    void onFileResult(Uri[] uris) {
        ValueCallback<Uri[]> cb = pendingFileCallback;
        pendingFileCallback = null;
        if (cb == null) return;
        try { cb.onReceiveValue(uris); } catch (Throwable ignored) {}
    }

    void destroy() {
        destroyed = true;
        onFileResult(null);
        try { view.destroy(); } catch (Throwable ignored) {}
    }

    // -----------------------------------------------------------------
    // <input type=file> (character-card import) needs a real picker.
    // -----------------------------------------------------------------
    private final class PickerClient extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback,
                                         FileChooserParams fileChooserParams) {
            if (destroyed || filePicker == null) return false;
            ValueCallback<Uri[]> previous = pendingFileCallback;
            pendingFileCallback = filePathCallback;
            if (previous != null) {
                try { previous.onReceiveValue(null); } catch (Throwable ignored) {}
            }
            main.post(() -> filePicker.open(REQ_WEBVIEW_FILE));
            return true;
        }
    }

    // Hard offline boundary: the UI is a local single page and never navigates
    // to http(s)/ws(s); such loads are refused like the GeckoView shell did.
    private final class LocalClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return isExternal(request == null || request.getUrl() == null ? null : request.getUrl().toString());
        }

        @Override
        @SuppressWarnings("deprecation")
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return isExternal(url);
        }
    }

    private static boolean isExternal(String url) {
        if (url == null) return false;
        String u = url.toLowerCase(Locale.ROOT);
        return u.startsWith("http://") || u.startsWith("https://")
                || u.startsWith("ws://") || u.startsWith("wss://");
    }
}