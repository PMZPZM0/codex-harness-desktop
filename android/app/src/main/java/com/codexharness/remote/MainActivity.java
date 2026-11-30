package com.codexharness.remote;

import android.app.DownloadManager;
import android.content.Intent;
import android.content.ContentValues;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.Manifest;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.speech.RecognizerIntent;
import android.text.TextUtils;
import android.util.Base64;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.TextView;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

import androidx.activity.result.ActivityResultLauncher;
import androidx.appcompat.app.AppCompatActivity;

import com.journeyapps.barcodescanner.ScanContract;
import com.journeyapps.barcodescanner.ScanOptions;

/**
 * 手机远控的安卓壳：优先加载 APK 内置静态手机页，连不上/资源缺失时回退电脑端 /r/mobile。
 *
 * ⛔ 服务器地址**内置在 flavor 里**（BuildConfig.BASE_URL）：装完只要输 6 位连接码。
 *    Codex Harness 版连 remote.ppz123.asia；PPcode 版连 ppcode.pptoken.cc:18443。
 * ⛔ 扫码保留：扫到的整条链接会覆盖内置地址（换域名/临时调试都还能用）。
 * ⛔ 界面逻辑在 APK 静态页里；引擎与数据仍由电脑端提供。
 * ⛔ 只允许 https：本机 usesCleartextTraffic=false。
 */
public class MainActivity extends AppCompatActivity {
    private static final String PREFS = "remote";
    private static final String KEY_BASE = "server_base";
    private static final String KEY_CONNECTED = "connected_once";
    private static final int FILE_CHOOSER_REQUEST = 2001;

    /** WebView 文件选择回调（＋ → 图片）。⚠️ 一次选择期间只允许一个挂起回调。 */
    private ValueCallback<Uri[]> fileChooserCallback;

    private WebView web;
    private View setup;
    private EditText code;
    private TextView hint;
    private String baseUrl;
    /** 配对进行中：按钮禁用，提示「正在配对 / 等待电脑端批准」 */
    private volatile boolean busy;
    /** 认证代际：回到配对页 / 断开时 +1，在途的自动登录与配对回调随之作废（⛔ 否则它会把用户又拽回对话，或把按钮永久置灰） */
    private volatile int authGen = 0;
    /** 配对页被用户主动切回（返回键）：期间任何迟到的页面加载都不许再把界面翻回对话页 */
    private volatile boolean setupPinned = false;

    private final ActivityResultLauncher<ScanOptions> scanLauncher =
            registerForActivityResult(new ScanContract(), result -> {
                if (result.getContents() == null) return;
                String raw = result.getContents().trim();
                // ⛔ 先判纯数字再 normalize：normalize 会给任意串补 https://，
                //    放后面的话「扫到 6 位码」这条永远走不到（会去加载 https://123456）。
                String digitsOfScan = raw.replaceAll("[^0-9]", "");
                if (!raw.toLowerCase(java.util.Locale.ROOT).startsWith("http") && digitsOfScan.length() == 6) {
                    if (code != null) code.setText(digitsOfScan);
                    startConnect(digitsOfScan);
                    return;
                }
                /* 10-29：中转地址是 https://<域名>/t/<设备ID>，必须**连路径前缀一起存**
                   （只存 origin 会丢设备 ID，打开就是 404）。没有 /r/ 的链接仍只取 origin。 */
                String scanned = baseOf(normalize(raw));
                if (scanned.isEmpty()) {
                    showSetup("二维码内容不是 https 链接：" + raw);
                    return;
                }
                baseUrl = scanned;
                prefs().edit().putString(KEY_BASE, baseUrl).apply();
                /* 二维码里带连接码（#code=）⇒ 扫完直接配对；没有码就把码填好等用户输。
                   ⛔ 配对全过程在 App 内完成，不再跳网页配对页。 */
                String scannedCode = codeFromFragment(raw);
                if (code != null) code.setText(scannedCode);
                if (!scannedCode.isEmpty()) startConnect(scannedCode);
                else showSetup("已连上电脑地址，请输入 6 位连接码");
            });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        web = findViewById(R.id.web);
        setup = findViewById(R.id.setup);
        code = findViewById(R.id.code);
        hint = findViewById(R.id.hint);
        /* 10-30：首页 / 会话 / 断开连接都收进网页顶栏左上角的「☰」菜单；这里只提供一个 JS 桥。 */
        web.addJavascriptInterface(new Object() {
            @android.webkit.JavascriptInterface
            public void disconnect() {
                runOnUiThread(MainActivity.this::confirmDisconnect);
            }
        }, "AndroidRemote");
        findViewById(R.id.connect).setOnClickListener(v -> startConnect(code == null ? "" : code.getText().toString()));
        findViewById(R.id.scan).setOnClickListener(v -> startScan());

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setAllowFileAccess(false);
        settings.setUserAgentString(settings.getUserAgentString() + " CodexHarnessRemote/" + BuildConfig.VERSION_NAME);
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, false);

        // 页面导航到 /apk 这类下载地址时交给系统下载管理器（带 cookie 走中转），装完通知栏点开即装
        web.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            try {
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                String cookie = CookieManager.getInstance().getCookie(url);
                if (cookie != null) request.addRequestHeader("Cookie", cookie);
                if (mimetype != null && mimetype.length() > 0) request.setMimeType(mimetype);
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                String name = (contentDisposition != null && contentDisposition.contains("filename=\""))
                        ? contentDisposition.split("filename=\"")[1].split("\"")[0] : "CodexRemote.apk";
                name = name.replaceAll("[^A-Za-z0-9._-]", "_");
                if (name.isEmpty()) name = "CodexRemote.apk";
                request.setDestinationInExternalFilesDir(this, android.os.Environment.DIRECTORY_DOWNLOADS, name);
                DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                if (manager != null) manager.enqueue(request);
            } catch (Exception ignored) {
                // 下载管理器不可用就退回系统浏览器
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored2) { }
            }
        });

        // ⛔ 不实现 onShowFileChooser 的话，页面里 <input type=file> 点了没反应 —— 手机相册选图全靠它
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileChooserCallback != null) fileChooserCallback.onReceiveValue(null);
                fileChooserCallback = callback;
                /* ⛔ 10-31 用户令：删除拍照功能（实机唤不起系统相机）—— 这里只做相册/文件选择，
                   页面端也不再有 capture 输入框；一次最多选 4 张。 */
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("image/*");
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    startActivityForResult(Intent.createChooser(intent, "选择图片"), FILE_CHOOSER_REQUEST);
                } catch (Exception error) {
                    fileChooserCallback = null;
                    showSetup("没有可以选图的应用");
                    return false;
                }
                return true;
            }
        });

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                Uri base = Uri.parse(baseUrl);
                String host = base.getHost();
                String target = uri.getHost();
                boolean sameOrigin = target != null && host != null && target.equalsIgnoreCase(host)
                        && String.valueOf(uri.getScheme()).equalsIgnoreCase(String.valueOf(base.getScheme()))
                        && uri.getPort() == base.getPort();
                if (sameOrigin) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                    // 没有浏览器可接管时保持当前页
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (url == null || !url.startsWith("http")) return;
                if (setupPinned) return;   // 用户在配对页：迟到加载不许把界面翻回对话
                setup.setVisibility(View.GONE);
                web.setVisibility(View.VISIBLE);
                /* 把设备秘密同步给页面：万一 cookie 被清，页面自己的 autoLogin 还能救回来
                   （前缀 = /t/<设备ID>；没有中转前缀时为空串） */
                int at = url.indexOf("/t/");
                if (at >= 0) {
                    int chat = url.indexOf("/r/", at);
                    String prefix = url.substring(at, chat > at ? chat : url.length()).split("[?#]")[0];
                    injectPairSecret(prefix);
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    showSetup("连不上：" + error.getDescription());
                }
            }

            // ⛔ 502/4xx 走的是 onReceivedHttpError（不是 onReceivedError）——不接的话手机上就是
            //    一整页英文“网页无法打开 / ERR_HTTP_RESPONSE_CODE_FAILURE”，看不出是电脑端没开
            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (!request.isForMainFrame()) return;
                int code = response.getStatusCode();
                if (code >= 400) {
                    showSetup(code == 502
                            ? "连不上：电脑端应用没打开，或远控服务没启动（HTTP 502）"
                            : "连不上：服务返回 HTTP " + code);
                }
            }
        });

        String fallback = decodeBase(BuildConfig.BASE_URL_B64);
        String stored = prefs().getString(KEY_BASE, "");
        /* 存的值可能带中转前缀（/t/<设备ID>）：整段 baseOf 才算完整入口 */
        String origin = baseOf(stored);
        /* 0.1.7：两个产品的中转域名串了（PPcode 包装过主仓地址 / 反之）就直接丢弃 ——
           否则手输 6 位码会打到另一台服务器，拿到 HTML 报「cannot be converted to JSONObject」。 */
        boolean staleBase = false;
        if (BuildConfig.STALE_BASE_HOST != null) {
            for (String host : BuildConfig.STALE_BASE_HOST.split(",")) {
                if (host != null && !host.isEmpty() && origin.contains(host)) { staleBase = true; break; }
            }
        }
        if (staleBase) {
            origin = "";
            prefs().edit().remove(KEY_BASE).apply();
        }
        baseUrl = origin.isEmpty() ? fallback : origin;
        // 连过一次之后，再打开 App 直接进对话：不带连接码，页面会用设备秘密自动登录；
        // 电脑端在线就永远是对话页，不需要重新连接。
        /* 连过一次：App 自己用设备秘密换新 cookie 再进对话（⛔ 不再让网页配对页出现） */
        if (prefs().getBoolean(KEY_CONNECTED, false)) autoLogin();
        else showSetup("");
    }

    /** 给网页一条不打断的提示（相机不可用等），⛔ 不切 setup 页 */
    private void notifyPage(String message) {
        if (web == null) return;
        final String quoted; try { quoted = JSONObject.quote(message); } catch (Exception e) { return; }
        web.post(() -> web.evaluateJavascript("window.onUploadNotice && onUploadNotice(" + quoted + ")", null));
    }

    private void confirmDisconnect() {
        new android.app.AlertDialog.Builder(this)
                .setTitle(R.string.disconnect_title)
                .setMessage(R.string.disconnect_body)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.disconnect, (dialog, which) -> disconnect())
                .show();
    }

    /** 断开：清 cookie / 自动登录标记 / 本机设备秘密，回到「连接电脑」。 */
    private void disconnect() {
        try {
            CookieManager cookies = CookieManager.getInstance();
            cookies.removeAllCookies(null);
            cookies.flush();
        } catch (Exception ignored) { /* 个别 ROM 不支持 flush */ }
        authGen += 1;
        prefs().edit().remove(KEY_CONNECTED).remove(secretKey()).apply();
        setBusy(false, "");
        if (code != null) code.setText("");
        try { web.stopLoading(); web.loadUrl("about:blank"); } catch (Exception ignored) { /* 页面已销毁 */ }
        web.setVisibility(View.GONE);
        setup.setVisibility(View.VISIBLE);
        hint.setText("已断开连接：可以重新输码，或扫码连接另一台电脑");
    }

    /** 已拿到 cookie：进对话页 */
    private void enterChat() {
        setupPinned = false;
        setBusy(false, "");
        prefs().edit().putBoolean(KEY_CONNECTED, true).apply();
        setup.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
        /* ⛔ 延迟一拍再加载：刚 setCookie 的凭据要确保已进 WebView 的 cookie store，
           否则首帧可能 401 → 又回到配对页（审查发现）。
           先试 APK 内置静态壳；资源缺失才回退电脑端 /r/mobile。 */
        web.postDelayed(this::loadChatPage, 150);
    }

    /** 优先加载 APK 内置静态手机页；运行时注入 API 前缀与品牌。失败回退远程页。 */
    private void loadChatPage() {
        String html = readAsset("mobile/index.html");
        if (html.isEmpty()) {
            web.loadUrl(baseUrl + "/r/mobile");
            return;
        }
        try {
            String prefix = Uri.parse(baseUrl).getPath();
            JSONObject config = new JSONObject();
            config.put("pathPrefix", prefix == null ? "" : prefix);
            config.put("brandName", getPackageName().startsWith("com.ppcode") ? "PPcode" : "Codex Harness");
            config.put("code", "");
            String inject = "<script>window.__REMOTE_CONFIG__=" + config.toString() + ";</script>";
            int scriptAt = html.indexOf("<script>");
            if (scriptAt >= 0) html = html.substring(0, scriptAt) + inject + html.substring(scriptAt);
            web.loadDataWithBaseURL(baseUrl, html, "text/html", "utf-8", baseUrl);
            web.postDelayed(() -> injectPairSecret(prefix == null ? "" : prefix), 500);
            /* 保险丝：静态壳脚本没跑起来（页面空白）就回退电脑端页 —— 宁可多一次网络请求，
               ⛔ 也不让用户对着白屏。只在本页仍可见、仍在对话页时生效（断开/回配对页后不许把页面拽回来）。 */
            web.postDelayed(() -> {
                if (setupPinned || web == null || web.getVisibility() != View.VISIBLE) return;
                String current = web.getUrl();
                if (current == null || !current.startsWith("http")) return;
                web.evaluateJavascript("(typeof window.__remoteBack === 'function') ? '1' : '0'", value -> {
                    if (!"\"1\"".equals(value) && !setupPinned && web != null && web.getVisibility() == View.VISIBLE) {
                        web.loadUrl(baseUrl + "/r/mobile");
                    }
                });
            }, 4000);
        } catch (Exception error) {
            web.loadUrl(baseUrl + "/r/mobile");
        }
    }

    /** 把设备秘密写进页面的 localStorage 兜底（cookie 被清时页面还能自动登录）。 */
    private void injectPairSecret(String prefix) {
        try {
            String secret = savedSecret();
            if (secret.isEmpty() || prefix == null || prefix.isEmpty()) return;
            String js = "try{localStorage.setItem('chm-pair-secret'+"
                    + JSONObject.quote(prefix) + "," + JSONObject.quote(secret) + ");"
                    + "localStorage.setItem('chm-pair-device'+" + JSONObject.quote(prefix) + ","
                    + JSONObject.quote(deviceId()) + ");}catch(e){}";
            web.evaluateJavascript(js, null);
        } catch (Exception ignored) { /* 注入失败不影响使用 */ }
    }

    /** 读取 APK assets；读取失败返回空串，由调用方回退远程页。 */
    private String readAsset(String name) {
        StringBuilder out = new StringBuilder();
        try (InputStream input = getAssets().open(name);
             BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) out.append(line).append('\n');
        } catch (Exception error) {
            return "";
        }
        return out.toString();
    }

    /** 二维码里的 #code=123456（有就自动配对，没有就让用户手输） */
    private String codeFromFragment(String url) {
        try {
            String fragment = Uri.parse(url).getFragment();
            if (fragment == null) return "";
            java.util.regex.Matcher matcher = java.util.regex.Pattern.compile("code=(\\d{6})").matcher(fragment);
            return matcher.find() ? matcher.group(1) : "";
        } catch (Exception error) {
            return "";
        }
    }

    private String deviceId() {
        String id = prefs().getString("device_id", "");
        if (id.isEmpty()) {
            id = "dev-" + java.util.UUID.randomUUID().toString().replace("-", "").substring(0, 12);
            prefs().edit().putString("device_id", id).apply();
        }
        return id;
    }

    private String deviceName() {
        String name = android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL;
        return name.length() > 40 ? name.substring(0, 40) : name;
    }

    private String secretKey() {
        return "secret:" + baseUrl;
    }

    private String savedSecret() {
        return prefs().getString(secretKey(), "");
    }

    private void saveSecret(String value) {
        prefs().edit().putString(secretKey(), value).apply();
    }

    private void setBusy(boolean value, String text) {
        busy = value;
        if (hint != null) hint.setText(text == null ? "" : text);
        View connectButton = findViewById(R.id.connect);
        View scanButton = findViewById(R.id.scan);
        if (connectButton != null) connectButton.setEnabled(!value);
        if (scanButton != null) scanButton.setEnabled(!value);
    }

    /** 手输 / 扫到的连接码 → 在 App 内完成配对（配对过程也显示在这里，⛔ 不跳网页配对页） */
    private void startConnect(String rawCode) {
        if (busy) return;
        String digits = rawCode == null ? "" : rawCode.replaceAll("[^0-9]", "");
        /* ⛔ 0.1.16：本机已存设备秘密时，空的「连接」= 重试自动登录（网络抖一下就要求重输码是假故障）。 */
        if (digits.isEmpty() && !savedSecret().isEmpty()) { autoLogin(); return; }
        if (digits.length() != 6) { showSetup("请输入电脑上显示的 6 位连接码"); return; }
        /* 0.1.7：手输码不强制先扫码 —— 没有存地址就直接用安装包内置的服务器。 */
        if (baseUrl == null || baseUrl.isEmpty()) {
            baseUrl = decodeBase(BuildConfig.BASE_URL_B64);
            prefs().edit().putString(KEY_BASE, baseUrl).apply();
        }
        if (code != null) code.setText(digits);
        final int gen = authGen;
        setBusy(true, "正在配对…");
        new Thread(() -> {
            try {
                List<String> jar = new ArrayList<>();
                JSONObject body = new JSONObject()
                        .put("code", digits)
                        .put("deviceId", deviceId())
                        .put("deviceName", deviceName())
                        .put("deviceSecret", savedSecret());
                HttpResult result = http("POST", "/api/pair", body.toString(), jar);
                JSONObject json = new JSONObject(result.body);
                if (!json.optBoolean("ok")) throw new Exception(json.optString("error", "配对失败"));
                String secret = json.optString("deviceSecret", "");
                if (!secret.isEmpty()) saveSecret(secret);
                applyCookies(result.cookies);
                adoptRelayPrefix(result.cookies);
                if (json.optBoolean("approved")) { runOnUiThread(() -> { if (gen == authGen) enterChat(); }); return; }
                String rid = json.optString("rid", "");
                runOnUiThread(() -> { if (gen == authGen) setBusy(true, "配对码正确，等待电脑端批准…"); });
                pollApproval(rid, jar, gen);
            } catch (Exception error) {
                runOnUiThread(() -> { if (gen == authGen) setBusy(false, "配对失败：" + String.valueOf(error.getMessage())); });
            }
        }).start();
    }

    private void pollApproval(String rid, List<String> jar, int gen) {
        long deadline = System.currentTimeMillis() + 120_000;
        while (System.currentTimeMillis() < deadline) {
            if (gen != authGen) return;
            try { Thread.sleep(1500); } catch (InterruptedException interrupted) { return; }
            try {
                HttpResult result = http("GET", "/api/pair-status?rid=" + Uri.encode(rid), null, jar);
                JSONObject json = new JSONObject(result.body);
                String status = json.optString("status", "");
                if ("approved".equals(status)) {
                    String secret = json.optString("deviceSecret", "");
                    if (!secret.isEmpty()) saveSecret(secret);
                    applyCookies(result.cookies);
                    adoptRelayPrefix(result.cookies);
                    runOnUiThread(() -> { if (gen == authGen) enterChat(); });
                    return;
                }
                if ("denied".equals(status)) { runOnUiThread(() -> { if (gen == authGen) setBusy(false, "电脑端拒绝了这次连接"); }); return; }
                if ("expired".equals(status)) { runOnUiThread(() -> { if (gen == authGen) setBusy(false, "配对码已过期，请刷新电脑端二维码后重试"); }); return; }
            } catch (Exception ignored) { /* 网络抖动：继续轮询 */ }
        }
        runOnUiThread(() -> { if (gen == authGen) setBusy(false, "等待批准超时，请重试"); });
    }

    /** 重开应用：用设备秘密换新 cookie 再进对话（accessToken 每次启动都重生成） */
    private void autoLogin() {
        if (savedSecret().isEmpty()) { showSetup(""); return; }
        final int gen = authGen;
        setBusy(true, "正在自动登录…");
        new Thread(() -> {
            String failure = "连接已失效，请重新输入连接码或扫码";
            for (int attempt = 0; attempt < 3; attempt += 1) {
                try {
                    List<String> jar = new ArrayList<>();
                    JSONObject body = new JSONObject()
                            .put("deviceId", deviceId())
                            .put("deviceName", deviceName())
                            .put("deviceSecret", savedSecret());
                    HttpResult result = http("POST", "/api/pair", body.toString(), jar);
                    JSONObject json = new JSONObject(result.body);
                    if (json.optBoolean("ok") && json.optBoolean("approved")) {
                        applyCookies(result.cookies);
                        adoptRelayPrefix(result.cookies);
                        runOnUiThread(() -> { if (gen == authGen) enterChat(); });
                        return;
                    }
                    if (!json.optBoolean("ok")) {
                        /* 11-17：电脑端不在线（status=offline）要继续重试；只有「秘密真的失效」才回配对页。
                           ⛔ 旧实现任何 ok:false 都直接 break —— 电脑端冷启动慢 1~2 秒就会把用户打回配对页。 */
                        failure = json.optString("error", "连接已失效，请重新输入连接码或扫码");
                        /* offline ⇒ 不 break，走下面的 sleep 后重试 */
                        if (!"offline".equals(json.optString("status", ""))) break;
                    }
                    failure = "电脑还没准备好，请稍后重试";
                } catch (Exception error) {
                    /* ⛔ 冷启动时中转还没连上（通常 1~2 秒）：重试几次再下结论，
                       否则用户会被要求白白重新输一次码（审查发现） */
                    failure = "连不上电脑：请确认电脑端应用在线，然后重试";
                }
                try { Thread.sleep(1500); } catch (InterruptedException interrupted) { return; }
            }
            final String message = failure;
            runOnUiThread(() -> { if (gen != authGen) return; showSetup(message); });
        }).start();
    }

    /** 配对成功后网关会下发 `chm_dev=<中转设备ID>`：补进 baseUrl，
     *  之后（包括重启）自动登录就走 `/t/<设备ID>/api/pair` 直连那台电脑，不再落到「只收 6 位码」的根地址。 */
    private void adoptRelayPrefix(List<String> cookies) {
        if (baseUrl == null || baseUrl.isEmpty() || baseUrl.contains("/t/")) return;
        for (String header : cookies) {
            String pair = header.split(";")[0];
            int eq = pair.indexOf('=');
            if (eq <= 0) continue;
            if (!"chm_dev".equals(pair.substring(0, eq).trim())) continue;
            String id = pair.substring(eq + 1).trim();
            if (!id.matches("[A-Za-z0-9_-]{8,24}")) continue;
            baseUrl = originOf(baseUrl) + "/t/" + id;
            prefs().edit().putString(KEY_BASE, baseUrl).apply();
            return;
        }
    }

    private void applyCookies(List<String> cookies) {
        CookieManager manager = CookieManager.getInstance();
        for (String header : cookies) {
            try { manager.setCookie(baseUrl, header); } catch (Exception ignored) { }
        }
        manager.flush();
    }

    private static class HttpResult {
        int status;
        String body;
        List<String> cookies = new ArrayList<>();
    }

    private HttpResult http(String method, String path, String json, List<String> jar) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(baseUrl + path).openConnection();
        connection.setRequestMethod(method);
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(20_000);
        connection.setRequestProperty("accept", "application/json");
        if (!jar.isEmpty()) connection.setRequestProperty("Cookie", TextUtils.join("; ", jar));
        if (json != null) {
            connection.setDoOutput(true);
            connection.setRequestProperty("content-type", "application/json");
            try (OutputStream output = connection.getOutputStream()) {
                output.write(json.getBytes(StandardCharsets.UTF_8));
            }
        }
        HttpResult result = new HttpResult();
        result.status = connection.getResponseCode();
        InputStream stream = result.status >= 400 ? connection.getErrorStream() : connection.getInputStream();
        StringBuilder text = new StringBuilder();
        if (stream != null) {
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) text.append(line);
            }
        }
        result.body = text.toString();
        for (java.util.Map.Entry<String, List<String>> entry : connection.getHeaderFields().entrySet()) {
            if (entry.getKey() == null || !"set-cookie".equalsIgnoreCase(entry.getKey())) continue;
            for (String value : entry.getValue()) {
                result.cookies.add(value);
                /* 同名 cookie 只留最新一条（pair 与 pair-status 都会下发，重复会让服务端解析到旧值） */
                String pair = value.split(";")[0];
                String name = pair.split("=")[0];
                jar.removeIf((existing) -> existing.split("=")[0].equals(name));
                jar.add(pair);
            }
        }
        connection.disconnect();
        return result;
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, MODE_PRIVATE);
    }

    private String normalize(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) return "";
        if (!value.toLowerCase(java.util.Locale.ROOT).startsWith("http://")
                && !value.toLowerCase(java.util.Locale.ROOT).startsWith("https://")) {
            value = "https://" + value;
        }
        while (value.endsWith("/")) value = value.substring(0, value.length() - 1);
        return value;
    }

    /** 完整入口 = scheme://host[:port] + 中转路径前缀（/t/<设备ID>）。
     *  ⛔ 只取 origin 会丢设备 ID（打开就是 404）；没有 /r/ 的普通链接仍只取 origin。 */
    private String baseOf(String url) {
        String origin = originOf(url);
        if (origin.isEmpty()) return "";
        Uri uri = Uri.parse(url);
        String path = uri.getPath() == null ? "" : uri.getPath();
        /* 11-17 修复「重启手机 App 配对就失效」：二维码现在是 `https://host/t/<设备ID>?p=1`，
           **没有 `/r/`**。旧逻辑只认 `/r/` 前的前缀 ⇒ 把 /t/<设备ID> 丢了 ⇒ 重启后的自动登录
           打到根地址，而根地址 /api/pair 只接受 6 位码 ⇒ 每次都要重配。这里先认 /t/<设备ID>。 */
        java.util.regex.Matcher tunnel = java.util.regex.Pattern
                .compile("^/t/([A-Za-z0-9_-]{8,24})(?:/|$)").matcher(path);
        if (tunnel.find()) return origin + "/t/" + tunnel.group(1);
        int cut = path.indexOf("/r/");
        if (cut > 0) return origin + path.substring(0, cut);
        return origin;
    }

    /** 只留 scheme://host[:port]：二维码里常带 `?p=1` 之类参数，拼路径前必须剥掉。 */
    private String originOf(String url) {
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme();
        String host = uri.getHost();
        if (scheme == null || host == null) return "";
        if (!"https".equalsIgnoreCase(scheme)) return "";
        return scheme.toLowerCase(java.util.Locale.ROOT) + "://" + host + (uri.getPort() > 0 ? ":" + uri.getPort() : "");
    }

    /** 内置中转地址在 APK 里是 XOR+base64：界面上不显示、strings 里也搜不到明文。 */
    private static String decodeBase(String encoded) {
        byte[] raw = Base64.decode(encoded, Base64.NO_WRAP);
        byte[] out = new byte[raw.length];
        for (int i = 0; i < raw.length; i++) out[i] = (byte) (raw[i] ^ 0x5a);
        return new String(out, java.nio.charset.StandardCharsets.UTF_8);
    }

    private void startScan() {
        ScanOptions options = new ScanOptions();
        options.setDesiredBarcodeFormats(ScanOptions.QR_CODE);
        options.setPrompt("对准电脑端「手机远控」里的二维码");
        options.setBeepEnabled(false);
        options.setOrientationLocked(true); // 竖屏扫码（用户令：不要横屏）
        scanLauncher.launch(options);
    }

    private void showSetup(String message) {
        /* ⛔ 10-31 用户实测「返回配对界面后卡死，啥也点不了」：
           根因是 enterChat() 只把 busy 置回 false、没恢复按钮可用（配对/自动登录期间 setBusy(true) 已把两个按钮禁用），
           用户一按返回切回 setup 就看到两个灰按钮 + 空提示 = 卡死。
           这里统一收口：显示配对页时**必然**恢复交互态，并作废在途的自动登录/配对（其回调不许再把用户拽走）。 */
        authGen += 1;
        setupPinned = true;
        setBusy(false, message);
        setup.setVisibility(View.VISIBLE);
        web.setVisibility(View.GONE);
    }

    @Override
    public void onBackPressed() {
        if (setup.getVisibility() == View.VISIBLE) {
            super.onBackPressed();
            return;
        }
        // 先让页面收掉面板 / ＋ 菜单再退出 —— 否则按返回直接把人踢回连接码页
        web.evaluateJavascript("(window.__remoteBack && window.__remoteBack()) ? '1' : '0'", value -> {
            if ("\"1\"".equals(value)) return;
            runOnUiThread(() -> {
                /* ⛔⛔ 10-31 用户实测（设计缺陷）：侧滑返回后落到「重新输入配对码」页，但设备秘密还在、
                   重启应用本来就能自动登录 ⇒ 让人再配对一次既多余又像被踢下线。
                   正确行为：页面自己的面板先收（上面的 __remoteBack）；收到最底层就把应用**退到后台**，
                   不改任何连接状态、不弹配对页。换电脑/换服务器走菜单里的「断开连接」（会清秘密并回配对页）。
                   ⛔ 不要改回 showSetup()：那会在已有秘密时显示一张要求重新输码的假配对页。 */
                moveTaskToBack(true);
            });
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != FILE_CHOOSER_REQUEST) { super.onActivityResult(requestCode, resultCode, data); return; }
        ValueCallback<Uri[]> callback = fileChooserCallback;
        fileChooserCallback = null;
        if (callback == null) return;
        Uri[] results = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                // 多选：上限 4 张，与页面端一致
                int count = Math.min(data.getClipData().getItemCount(), 4);
                results = new Uri[count];
                for (int i = 0; i < count; i++) results[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) {
                results = new Uri[]{ data.getData() };
            }
        }
        callback.onReceiveValue(results);
    }

    @Override
    protected void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.loadUrl("about:blank");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
