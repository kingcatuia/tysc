package io.github.kingcatuia.tysc;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.View;
import android.widget.Button;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONArray;
import org.json.JSONObject;

/** Control screen: start / stop the Bridge, status, how to connect Minecraft, platforms, Dashboard, console log. */
public class MainActivity extends Activity {
    private static final int REQ_NOTIFICATIONS = 100;
    private static final long TICK_MS = 1500;

    private enum UiState { STOPPED, STARTING, RUNNING, STOPPING, ERROR }

    private static final class Snapshot {
        UiState state = UiState.STOPPED;
        Status status;
        JSONObject api;
        String console = "";
        List<String> lanIps = new ArrayList<>();
        int wsPort;
        int webPort;
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy = new AtomicBoolean(false);
    private volatile boolean consoleShown;
    private Store store;
    private Prefs prefs;
    private Snapshot last;
    private String copyLan = "";

    private TextView statusText;
    private TextView statusDetail;
    private TextView statusError;
    private TextView cmdLocal;
    private TextView cmdLan;
    private TextView lanLabel;
    private TextView platformsText;
    private TextView consoleText;
    private TextView footerVersion;
    private TextView footerRuntime;
    private Button btnToggle;
    private Button btnCopyLan;
    private Button btnConnectAll;
    private Button btnDisconnectAll;
    private Button btnDashboard;
    private Button btnBrowser;
    private Button btnConsole;

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            refresh();
            handler.postDelayed(this, TICK_MS);
        }
    };

    @Override
    protected void attachBaseContext(Context base) {
        super.attachBaseContext(Lang.wrap(base));
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        store = new Store(this);
        prefs = new Prefs(this);

        statusText = (TextView) findViewById(R.id.statusText);
        statusDetail = (TextView) findViewById(R.id.statusDetail);
        statusError = (TextView) findViewById(R.id.statusError);
        cmdLocal = (TextView) findViewById(R.id.cmdLocal);
        cmdLan = (TextView) findViewById(R.id.cmdLan);
        lanLabel = (TextView) findViewById(R.id.lanLabel);
        platformsText = (TextView) findViewById(R.id.platformsText);
        consoleText = (TextView) findViewById(R.id.consoleText);
        footerVersion = (TextView) findViewById(R.id.footerVersion);
        footerRuntime = (TextView) findViewById(R.id.footerRuntime);
        btnToggle = (Button) findViewById(R.id.btnToggle);
        btnCopyLan = (Button) findViewById(R.id.btnCopyLan);
        btnConnectAll = (Button) findViewById(R.id.btnConnectAll);
        btnDisconnectAll = (Button) findViewById(R.id.btnDisconnectAll);
        btnDashboard = (Button) findViewById(R.id.btnDashboard);
        btnBrowser = (Button) findViewById(R.id.btnBrowser);
        btnConsole = (Button) findViewById(R.id.btnConsole);

        findViewById(R.id.btnSettings).setOnClickListener(v -> startActivity(new Intent(this, SettingsActivity.class)));
        btnToggle.setOnClickListener(v -> {
            if (last == null) return;
            if (last.state == UiState.RUNNING || last.state == UiState.STARTING) stopBridge();
            else if (last.state == UiState.STOPPED || last.state == UiState.ERROR) startBridge();
        });
        findViewById(R.id.btnCopyLocal).setOnClickListener(v -> copy("/connect ws://127.0.0.1:" + (last == null ? prefs.wsPort() : last.wsPort)));
        btnCopyLan.setOnClickListener(v -> {
            if (!copyLan.isEmpty()) copy(copyLan);
        });
        btnConnectAll.setOnClickListener(v -> platformsAction("/api/start"));
        btnDisconnectAll.setOnClickListener(v -> platformsAction("/api/stop"));
        btnDashboard.setOnClickListener(v -> startActivity(new Intent(this, DashboardActivity.class)));
        btnBrowser.setOnClickListener(v -> openBrowser());
        findViewById(R.id.btnBattery).setOnClickListener(v -> openBatterySettings());
        findViewById(R.id.btnLicenses).setOnClickListener(v -> showLicenses());
        btnConsole.setOnClickListener(v -> {
            consoleShown = !consoleShown;
            consoleText.setVisibility(consoleShown ? View.VISIBLE : View.GONE);
            btnConsole.setText(consoleShown ? R.string.btn_console_hide : R.string.btn_console_show);
            refresh();
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        handler.post(tick);
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(tick);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        io.shutdownNow();
        super.onDestroy();
    }

    // ------------------------------------------------------------------------------------------- polling
    private void refresh() {
        if (!busy.compareAndSet(false, true)) return;
        try {
            io.execute(() -> {
                Snapshot s = null;
                try {
                    s = load();
                } catch (Throwable ignored) {
                    // try again at the next tick
                }
                final Snapshot result = s;
                handler.post(() -> {
                    busy.set(false);
                    if (result != null && !isFinishing() && !isDestroyed()) render(result);
                });
            });
        } catch (RejectedExecutionException e) {
            busy.set(false);
        }
    }

    /** Background thread: files, process list and one local HTTP request. */
    private Snapshot load() {
        Snapshot s = new Snapshot();
        s.status = Status.read(store.status());
        boolean wanted = store.wantRunning();
        boolean alive = Store.nodeProcessAlive(this);
        int guess = s.status != null && s.status.webPort > 0 ? s.status.webPort : prefs.webPort();
        s.api = BridgeClient.state(guess, prefs.token());
        boolean up = alive || s.api != null;
        String st = s.status == null ? "" : s.status.state;

        if ("error".equals(st)) s.state = UiState.ERROR;
        else if (up && (!wanted || "stopping".equals(st))) s.state = UiState.STOPPING;
        else if (up && s.api != null) s.state = UiState.RUNNING;
        else if (up || (wanted && System.currentTimeMillis() - store.desiredSince() < 20000)) s.state = UiState.STARTING;
        else s.state = UiState.STOPPED;

        boolean live = s.state == UiState.RUNNING || s.state == UiState.STARTING || s.state == UiState.STOPPING;
        s.wsPort = live && s.status != null && s.status.wsPort > 0 ? s.status.wsPort : prefs.wsPort();
        s.webPort = live && s.status != null && s.status.webPort > 0 ? s.status.webPort : prefs.webPort();
        s.lanIps = Net.lanIps(this);
        if (consoleShown) s.console = Store.readTail(store.console(), 6000);
        return s;
    }

    // ------------------------------------------------------------------------------------------- drawing
    private void render(Snapshot s) {
        last = s;

        // language: the Dashboard can change it too; the Bridge keeps it, the app follows (not right after a change made here)
        JSONObject appInfo = s.api == null ? null : s.api.optJSONObject("app");
        String bridgeLang = appInfo == null ? "" : appInfo.optString("lang", "");
        if (("vi".equals(bridgeLang) || "en".equals(bridgeLang)) && !bridgeLang.equals(prefs.lang()) && prefs.langAgeMs() > 10000) {
            prefs.adoptLang(bridgeLang);
            recreate();
            return;
        }

        int color;
        String label;
        String detail;
        switch (s.state) {
            case RUNNING: {
                label = getString(R.string.status_running);
                color = getColor(R.color.ok);
                StringBuilder d = new StringBuilder(getString(R.string.detail_running, s.wsPort, s.webPort));
                if (s.status != null && s.status.lan) d.append('\n').append(getString(R.string.detail_lan_on));
                JSONObject mc = s.api == null ? null : s.api.optJSONObject("minecraft");
                JSONArray sessions = mc == null ? null : mc.optJSONArray("sessions");
                int n = sessions == null ? 0 : sessions.length();
                d.append('\n').append(n > 0 ? getString(R.string.detail_mc_connected, n) : getString(R.string.detail_mc_waiting));
                detail = d.toString();
                break;
            }
            case STARTING:
                label = getString(R.string.status_starting);
                color = getColor(R.color.warn);
                detail = getString(R.string.detail_starting);
                break;
            case STOPPING:
                label = getString(R.string.status_stopping);
                color = getColor(R.color.warn);
                detail = "";
                break;
            case ERROR:
                label = getString(R.string.status_error);
                color = getColor(R.color.bad);
                detail = "";
                break;
            default:
                label = getString(R.string.status_stopped);
                color = getColor(R.color.text_muted);
                detail = getString(R.string.detail_stopped);
                break;
        }
        statusText.setText("● " + label);
        statusText.setTextColor(color);
        statusDetail.setText(detail);
        statusDetail.setVisibility(detail.isEmpty() ? View.GONE : View.VISIBLE);
        String err = s.state == UiState.ERROR && s.status != null ? errorText(s.status) : "";
        statusError.setText(err);
        statusError.setVisibility(err.isEmpty() ? View.GONE : View.VISIBLE);

        if (s.state == UiState.RUNNING || s.state == UiState.STARTING) {
            btnToggle.setText(R.string.btn_stop);
            btnToggle.setBackgroundResource(R.drawable.btn_danger);
            enable(btnToggle, true);
        } else if (s.state == UiState.STOPPING) {
            btnToggle.setText(R.string.btn_stopping);
            enable(btnToggle, false);
        } else {
            btnToggle.setText(R.string.btn_start);
            btnToggle.setBackgroundResource(R.drawable.btn_primary);
            enable(btnToggle, true);
        }

        cmdLocal.setText("/connect ws://127.0.0.1:" + s.wsPort);
        if (s.lanIps.isEmpty()) {
            cmdLan.setText(R.string.connect_no_lan);
            copyLan = "";
        } else {
            StringBuilder b = new StringBuilder();
            for (String ip : s.lanIps) {
                if (b.length() > 0) b.append('\n');
                b.append("/connect ws://").append(ip).append(':').append(s.wsPort);
            }
            cmdLan.setText(b.toString());
            copyLan = "/connect ws://" + s.lanIps.get(0) + ":" + s.wsPort;
        }
        lanLabel.setVisibility(View.VISIBLE);
        enable(btnCopyLan, !copyLan.isEmpty());

        platformsText.setText(platformsSummary(s));
        boolean running = s.state == UiState.RUNNING;
        enable(btnConnectAll, running);
        enable(btnDisconnectAll, running);
        enable(btnDashboard, running);
        enable(btnBrowser, running);

        footerVersion.setText(getString(R.string.version_fmt, versionName()));
        if (s.status != null && !s.status.node.isEmpty()) {
            footerRuntime.setText(getString(R.string.runtime_fmt, s.status.node, s.status.arch));
            footerRuntime.setVisibility(View.VISIBLE);
        } else {
            footerRuntime.setVisibility(View.GONE);
        }
        if (consoleShown) consoleText.setText(s.console.isEmpty() ? getString(R.string.console_empty) : s.console);
    }

    private static void enable(Button b, boolean on) {
        b.setEnabled(on);
        b.setAlpha(on ? 1f : 0.45f);
    }

    private String errorText(Status st) {
        String which = "web".equals(st.which) ? getString(R.string.which_web) : getString(R.string.which_ws);
        switch (st.code) {
            case "port_in_use":
                return getString(R.string.err_port_in_use, st.port, which);
            case "listen_failed":
                return getString(R.string.err_listen_failed, st.port, which, st.errno);
            case "bad_args":
                return getString(R.string.err_bad_args, st.message);
            case "native_load":
                return getString(R.string.err_native, st.message);
            case "crash_loop":
                return getString(R.string.err_crash_loop);
            case "start_timeout":
                return getString(R.string.err_timeout);
            case "prepare_failed":
                return getString(R.string.err_prepare, st.message);
            case "node_exited":
                return getString(R.string.err_node_exited, st.message);
            default:
                return st.message.isEmpty() ? st.code : st.message;
        }
    }

    private String platformsSummary(Snapshot s) {
        JSONObject pf = s.api == null ? null : s.api.optJSONObject("platforms");
        if (pf == null) return getString(R.string.platforms_stopped);
        String[][] names = {{"twitch", "Twitch"}, {"youtube", "YouTube"}, {"kick", "Kick"}, {"tiktok", "TikTok"}};
        StringBuilder sb = new StringBuilder();
        for (String[] n : names) {
            JSONObject p = pf.optJSONObject(n[0]);
            if (p == null) continue;
            boolean enabled = p.optBoolean("enabled", false);
            String state = enabled ? p.optString("state", "idle") : "disabled";
            String channel = p.optString("channel", "");
            if (sb.length() > 0) sb.append('\n');
            sb.append(getString(R.string.platform_line, n[1], stateLabel(state)));
            if (enabled && !channel.isEmpty()) sb.append(getString(R.string.platform_channel, channel));
        }
        return sb.length() == 0 ? getString(R.string.platforms_stopped) : sb.toString();
    }

    private String stateLabel(String state) {
        switch (state) {
            case "connecting":
                return getString(R.string.pf_state_connecting);
            case "connected":
                return getString(R.string.pf_state_connected);
            case "offline":
                return getString(R.string.pf_state_offline);
            case "error":
                return getString(R.string.pf_state_error);
            case "disabled":
                return getString(R.string.pf_state_disabled);
            default:
                return getString(R.string.pf_state_idle);
        }
    }

    private String versionName() {
        try {
            String v = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            return v == null ? "" : v;
        } catch (Exception e) {
            return "";
        }
    }

    // ------------------------------------------------------------------------------------------- actions
    private void startBridge() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFICATIONS);
            return;
        }
        launchService();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        // the Bridge also works when the notification is refused: Android then only hides the notification
        if (requestCode == REQ_NOTIFICATIONS) launchService();
    }

    private void launchService() {
        store.setDesired(true); // shows "starting" at once
        store.stopFlag().delete();
        store.status().delete();
        Intent i = new Intent(this, BridgeService.class).setAction(BridgeService.ACTION_START);
        try {
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(i);
            else startService(i);
        } catch (Throwable e) {
            store.setDesired(false);
            Toast.makeText(this, String.valueOf(e), Toast.LENGTH_LONG).show();
        }
        refresh();
    }

    private void stopBridge() {
        store.setDesired(false);
        try {
            startService(new Intent(this, BridgeService.class).setAction(BridgeService.ACTION_STOP));
        } catch (Throwable e) {
            Toast.makeText(this, String.valueOf(e), Toast.LENGTH_LONG).show();
        }
        refresh();
    }

    /** Connect / disconnect every enabled platform: the same buttons as in the Dashboard. */
    private void platformsAction(final String path) {
        final int port = last == null ? prefs.webPort() : last.webPort;
        final String token = prefs.token();
        try {
            io.execute(() -> {
                BridgeClient.post(port, token, path, "{}");
                handler.post(this::refresh);
            });
        } catch (RejectedExecutionException ignored) {
            // the screen is closing
        }
    }

    private void copy(String text) {
        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm == null) return;
        cm.setPrimaryClip(ClipData.newPlainText("tysc", text));
        Toast.makeText(this, R.string.copied, Toast.LENGTH_SHORT).show();
    }

    private void openBrowser() {
        String token = prefs.token();
        int port = last == null ? prefs.webPort() : last.webPort;
        String url = "http://127.0.0.1:" + port + "/" + (token.isEmpty() ? "" : "?token=" + token);
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, R.string.err_no_browser, Toast.LENGTH_SHORT).show();
        }
    }

    /** Licences and notices of the app and of the software inside it: assets/licenses.txt, made by the build (packLicenses). */
    private void showLicenses() {
        String text;
        try (InputStream in = getAssets().open("licenses.txt")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream(160 * 1024);
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            text = new String(out.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception e) {
            Toast.makeText(this, R.string.licenses_missing, Toast.LENGTH_SHORT).show();
            return;
        }
        TextView body = new TextView(this);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        body.setPadding(pad, pad, pad, pad);
        body.setTypeface(Typeface.MONOSPACE);
        body.setTextSize(11);
        body.setTextColor(getColor(R.color.text));
        body.setText(text);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(body);
        new AlertDialog.Builder(this).setTitle(R.string.btn_licenses).setView(scroll).setPositiveButton(R.string.btn_close, null).show();
    }

    private void openBatterySettings() {
        try {
            startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
        } catch (Exception e) {
            try {
                startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
            } catch (Exception ignored) {
                // no settings screen to open
            }
        }
    }
}
