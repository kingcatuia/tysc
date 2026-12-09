package io.github.kingcatuia.tysc;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;
import android.widget.Toast;

/** The web Dashboard of the Bridge (bridge/web/index.html), shown inside the app: platforms, chat preview, test message, activity log. */
public class DashboardActivity extends Activity {
    private WebView web;
    private TextView msg;
    private Prefs prefs;
    private Store store;
    private boolean failed;

    @Override
    protected void attachBaseContext(Context base) {
        super.attachBaseContext(Lang.wrap(base));
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_dashboard);
        prefs = new Prefs(this);
        store = new Store(this);
        web = (WebView) findViewById(R.id.web);
        msg = (TextView) findViewById(R.id.msg);
        findViewById(R.id.btnClose).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                finish();
            }
        });
        findViewById(R.id.btnReload).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                load();
            }
        });
        findViewById(R.id.btnBrowser).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                openExternal(url());
            }
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); // the Dashboard is a script driven page served by the Bridge on this phone
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (isLocal(u)) return false;
                openExternal(u.toString()); // anything that is not the Bridge opens in the browser
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    failed = true;
                    msg.setVisibility(View.VISIBLE);
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!failed) msg.setVisibility(View.GONE);
            }
        });
        load();
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.stopLoading();
            web.destroy();
        }
        super.onDestroy();
    }

    private void load() {
        failed = false;
        msg.setVisibility(View.GONE);
        web.loadUrl(url());
    }

    private int port() {
        Status st = Status.read(store.status());
        return st != null && st.webPort > 0 ? st.webPort : prefs.webPort();
    }

    private String url() {
        String token = prefs.token();
        return "http://127.0.0.1:" + port() + "/" + (token.isEmpty() ? "" : "?token=" + token);
    }

    private boolean isLocal(Uri u) {
        String host = u.getHost();
        return ("127.0.0.1".equals(host) || "localhost".equals(host)) && u.getPort() == port();
    }

    private void openExternal(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.err_no_browser, Toast.LENGTH_SHORT).show();
        }
    }
}
