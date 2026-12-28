package io.github.yuridrak.botolo;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Environment;
import android.os.Message;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.SslErrorHandler;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

/**
 * The page of the person's own Botolo server, in an app of its own. It asks for the server's address once and opens
 * that address alone: every other link goes to the phone's browser. The page gets nothing of the phone but what a
 * browser gives it (a file the person picks), and there is no bridge from the page to this code.
 */
public final class MainActivity extends Activity {
    private static final int PICK = 1;
    private FrameLayout root;
    private WebView web;
    private String origin;
    private boolean failed;
    private ValueCallback<Uri[]> picking;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        root = new FrameLayout(this);
        // under the status bar, over the keyboard: from Android 15 on an app keeps clear of them itself
        root.setOnApplyWindowInsetsListener((v, in) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            return in.consumeSystemWindowInsets();
        });
        setContentView(root);
        origin = getPreferences(MODE_PRIVATE).getString("origin", null);
        if (origin == null) ask(null); else open(state);
    }

    /** `bot.example.com` as `https://bot.example.com`; null when it isn't an address. http only for this phone itself. */
    static String originOf(String typed) {
        String s = typed.trim();
        if (s.isEmpty() || s.matches(".*\\s.*")) return null;
        if (!s.contains("://")) s = (s.matches("(?i)localhost(:\\d+)?(/.*)?") ? "http://" : "https://") + s;
        java.net.URI u;
        try { u = new java.net.URI(s); } catch (java.net.URISyntaxException e) { return null; }
        String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase(java.util.Locale.ROOT);
        String host = u.getHost() == null ? null : u.getHost().toLowerCase(java.util.Locale.ROOT);
        if (host == null || u.getUserInfo() != null) return null;
        boolean here = host.equals("localhost");
        if (!(scheme.equals("https") || (scheme.equals("http") && here)) || (!here && !host.contains("."))) return null;
        int port = u.getPort();
        return scheme + "://" + host + (port == -1 || port == (scheme.equals("https") ? 443 : 80) ? "" : ":" + port);
    }

    private boolean mine(Uri u) { return origin != null && origin.equals(originOf(u.toString())); }

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    private LinearLayout screen() {
        if (web != null) { root.removeView(web); web.destroy(); web = null; }
        root.removeAllViews();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(28), dp(28), dp(28), dp(28));
        FrameLayout.LayoutParams at = new FrameLayout.LayoutParams(Math.min(dp(420), getResources().getDisplayMetrics().widthPixels), -2, Gravity.CENTER);
        ImageView icon = new ImageView(this);
        icon.setImageResource(R.mipmap.icon);
        box.addView(icon, new LinearLayout.LayoutParams(dp(72), dp(72)));
        root.addView(box, at);
        return box;
    }

    private TextView text(LinearLayout box, String s, int size) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(size);
        t.setPadding(0, dp(12), 0, 0);
        box.addView(t);
        return t;
    }

    /** Asks for the server's address. */
    private void ask(String had) {
        LinearLayout box = screen();
        text(box, getString(R.string.title), 24);
        text(box, getString(R.string.body), 16);
        EditText field = new EditText(this);
        field.setHint(R.string.hint);
        field.setSingleLine();
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        field.setImeOptions(EditorInfo.IME_ACTION_GO);
        if (had != null) field.setText(had);
        box.addView(field, new LinearLayout.LayoutParams(-1, -2));
        TextView error = text(box, "", 14);
        Button go = new Button(this);
        go.setText(R.string.open);
        box.addView(go, new LinearLayout.LayoutParams(-1, -2));
        Runnable done = () -> {
            String o = originOf(field.getText().toString());
            if (o == null) { error.setText(R.string.bad); return; }
            origin = o;
            getPreferences(MODE_PRIVATE).edit().putString("origin", o).apply();
            open(null);
        };
        go.setOnClickListener(v -> done.run());
        field.setOnEditorActionListener((v, id, e) -> { done.run(); return true; });
    }

    private void sorry(String why) {
        failed = true;
        LinearLayout box = screen();
        text(box, why, 16);
        Button again = new Button(this);
        again.setText(R.string.retry);
        again.setOnClickListener(v -> open(null));
        box.addView(again, new LinearLayout.LayoutParams(-1, -2));
        Button change = new Button(this);
        change.setText(R.string.change);
        change.setOnClickListener(v -> ask(origin));
        box.addView(change, new LinearLayout.LayoutParams(-1, -2));
    }

    private void outside(Uri u) {
        String s = u.getScheme();
        if (!"https".equals(s) && !"http".equals(s) && !"mailto".equals(s)) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (ActivityNotFoundException e) { /* no browser */ }
    }

    private void open(Bundle state) {
        failed = false;
        root.removeAllViews();
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(true);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (!r.isForMainFrame() || mine(r.getUrl())) return false;
                outside(r.getUrl());
                return true;
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) v.post(() -> { if (v == web) sorry(getString(R.string.unreachable, origin)); });
            }
            @Override public void onReceivedSslError(WebView v, SslErrorHandler h, SslError e) {
                h.cancel();
                if (mine(Uri.parse(e.getUrl()))) v.post(() -> { if (v == web) sorry(getString(R.string.unsafe, origin)); });
            }
            @Override public boolean onRenderProcessGone(WebView v, android.webkit.RenderProcessGoneDetail d) {
                if (v == web) { root.removeView(web); web.destroy(); web = null; open(null); }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            // a link that asks for a window of its own (an app's sign-in): the phone's browser
            @Override public boolean onCreateWindow(WebView v, boolean dialog, boolean touched, Message result) {
                WebView hop = new WebView(MainActivity.this);
                hop.setWebViewClient(new WebViewClient() {
                    @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) { away(w, r.getUrl().toString()); return true; }
                    @Override public void onPageStarted(WebView w, String url, Bitmap icon) { if (!"about:blank".equals(url)) { w.stopLoading(); away(w, url); } }
                    private boolean gone;
                    private void away(WebView w, String url) {
                        if (gone) return;
                        gone = true;
                        Uri u = Uri.parse(url);
                        if (mine(u) && web != null) web.loadUrl(url); else outside(u);
                        w.post(w::destroy);
                    }
                });
                ((WebView.WebViewTransport) result.obj).setWebView(hop);
                result.sendToTarget();
                return true;
            }
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (picking != null) picking.onReceiveValue(null);
                picking = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try { startActivityForResult(i, PICK); } catch (ActivityNotFoundException e) { picking = null; return false; }
                return true;
            }
        });
        web.setDownloadListener((url, agent, disposition, type, length) -> {
            // (the session's cookie goes to the server's own address alone)
            if (!mine(Uri.parse(url))) { outside(Uri.parse(url)); return; }
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
            r.addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url));
            r.setMimeType(type);
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            String name = URLUtil.guessFileName(url, disposition, type);
            if (android.os.Build.VERSION.SDK_INT >= 29) r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            else r.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, name);
            ((DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE)).enqueue(r);
            Toast.makeText(this, R.string.saving, Toast.LENGTH_SHORT).show();
        });
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        if (state == null || web.restoreState(state) == null) web.loadUrl(origin + "/");
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        if (code != PICK || picking == null) return;
        Uri[] got = null;
        if (result == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                got = new Uri[data.getClipData().getItemCount()];
                for (int i = 0; i < got.length; i++) got[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) got = new Uri[] { data.getData() };
        }
        picking.onReceiveValue(got);
        picking = null;
    }

    @Override public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack(); else super.onBackPressed();
    }

    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); if (web != null && !failed) web.saveState(out); }
    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }
    @Override protected void onDestroy() { if (web != null) web.destroy(); super.onDestroy(); }
}
