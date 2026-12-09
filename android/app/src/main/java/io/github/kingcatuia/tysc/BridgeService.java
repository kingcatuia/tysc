package io.github.kingcatuia.tysc;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.Process;
import android.system.Os;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;

/**
 * Foreground service that runs the Bridge. It lives in its own process (":node"): Node.js can be started only once per process
 * and cannot be restarted inside it, so "stop" asks the Bridge to shut down cleanly (run/stop) and then ends this process.
 *
 * Files shared with bridge/src/android.js (all in run/): stop, status.json, desired, console.log, lan-ips.txt.
 */
public class BridgeService extends Service {
    static final String ACTION_START = "io.github.kingcatuia.tysc.action.START";
    static final String ACTION_STOP = "io.github.kingcatuia.tysc.action.STOP";

    private static final String CHANNEL_ID = "bridge";
    private static final int NOTIFICATION_ID = 7131;
    private static final long START_TIMEOUT_MS = 60000;
    private static final long STOP_GRACE_MS = 6000;
    private static final long KILL_DELAY_MS = 400;
    private static final long MONITOR_MS = 400;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private Store store;
    private Prefs prefs;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private boolean begun;
    private boolean finishing;
    private boolean stopRequested;
    private long beganAt;
    private int ticks;
    private String lastLan = "";
    private String lastNotification = "";

    @Override
    protected void attachBaseContext(Context base) {
        super.attachBaseContext(Lang.wrap(base));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        store = new Store(this);
        prefs = new Prefs(this);
        createChannel();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            requestStop();
            return START_NOT_STICKY;
        }
        // a null intent = Android restarted the service after the process was killed (memory pressure, "force stop" excluded)
        boolean automatic = intent == null;
        if (automatic && !store.wantRunning()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!enterForeground(getString(R.string.notif_starting))) {
            Status.writeError(store, "foreground_denied", "Android did not allow the foreground service");
            store.setDesired(false);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!begun) {
            begun = true;
            begin(automatic);
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        releaseLocks();
        super.onDestroy();
    }

    // ------------------------------------------------------------------------------------------- start
    private void begin(boolean automatic) {
        beganAt = System.currentTimeMillis();
        if (automatic) {
            saveLastCrashLog();
            if (!allowAutomaticRestart()) {
                fail("crash_loop", "");
                return;
            }
        } else {
            Store.writeText(store.restarts(), "");
        }
        store.setDesired(true);
        store.stopFlag().delete();
        store.status().delete();
        acquireLocks();
        handler.postDelayed(monitor, MONITOR_MS);
        new Thread(new Runnable() {
            @Override
            public void run() {
                prepareAndRun();
            }
        }, "tysc-prepare").start();
    }

    /** Worker thread: unpack the Node.js project, publish the LAN addresses, then run Node.js in its own big-stack thread. */
    private void prepareAndRun() {
        try {
            NodeProject.ensure(this, store);
        } catch (final Exception e) {
            handler.post(new Runnable() {
                @Override
                public void run() {
                    fail("prepare_failed", String.valueOf(e.getMessage()));
                }
            });
            return;
        }
        refreshLan();
        try {
            Os.setenv("TYSC_RUN_DIR", store.runDir.getAbsolutePath(), true);
            Os.setenv("TYSC_LAN_IPS_FILE", store.lanIps().getAbsolutePath(), true);
            Os.setenv("HOME", store.dataDir.getAbsolutePath(), true);
            Os.setenv("TMPDIR", getCacheDir().getAbsolutePath(), true);
        } catch (final Throwable e) {
            handler.post(new Runnable() {
                @Override
                public void run() {
                    fail("prepare_failed", String.valueOf(e));
                }
            });
            return;
        }
        final String[] args = nodeArgs();
        Thread node = new Thread(null, new Runnable() {
            @Override
            public void run() {
                int code = -1;
                Throwable error = null;
                try {
                    code = NodeBridge.run(args); // returns only when Node.js ends
                } catch (Throwable e) {
                    error = e;
                }
                final int fcode = code;
                final Throwable ferror = error;
                handler.post(new Runnable() {
                    @Override
                    public void run() {
                        onNodeEnded(fcode, ferror);
                    }
                });
            }
        }, "tysc-node", 4L * 1024 * 1024);
        node.start();
    }

    private String[] nodeArgs() {
        List<String> a = new ArrayList<>();
        a.add("node");
        a.add("--max-old-space-size=192"); // the Bridge needs a few dozen MB; the limit protects low-end phones
        a.add(store.entry().getAbsolutePath());
        a.add("--config");
        a.add(store.config().getAbsolutePath());
        a.add("--port");
        a.add(String.valueOf(prefs.wsPort()));
        a.add("--web-port");
        a.add(String.valueOf(prefs.webPort()));
        a.add("--lang");
        a.add(prefs.lang());
        String token = prefs.token();
        if (prefs.lan() && !token.isEmpty()) a.add("--lan"); // Settings always provides a token with LAN access
        if (!token.isEmpty()) {
            a.add("--token");
            a.add(token);
        }
        return a.toArray(new String[0]);
    }

    /**
     * Node.js ends the whole process by itself (exit) after an error it cannot handle, for example a syntax error while it loads the Bridge,
     * so the app only learns about it from Android's automatic restart. Node.js's message is still in Android's log (readable by the app
     * for its own processes): keep the last lines in the console log, which the main screen can show.
     */
    private void saveLastCrashLog() {
        try {
            java.lang.Process p = new ProcessBuilder("logcat", "-d", "-t", "400", "-s", "nodejs:V", "TYSC-Node:V").redirectErrorStream(true).start();
            ArrayDeque<String> tail = new ArrayDeque<>();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = r.readLine()) != null) {
                    tail.addLast(line.length() > 600 ? line.substring(0, 600) : line);
                    if (tail.size() > 40) tail.removeFirst();
                }
            }
            p.destroy();
            if (tail.isEmpty()) return;
            StringBuilder sb = new StringBuilder(Store.readTail(store.console(), 100 * 1024));
            if (sb.length() > 0 && sb.charAt(sb.length() - 1) != '\n') sb.append('\n');
            sb.append("---- the Bridge process ended; last Node.js output from the Android log ----\n");
            for (String l : tail) sb.append(l).append('\n');
            Store.writeText(store.console(), sb.toString());
        } catch (Throwable ignored) {
            // diagnostics only
        }
    }

    /** Android restarts a killed service by itself; stop doing so when it keeps dying (3 automatic starts within 2 minutes). */
    private boolean allowAutomaticRestart() {
        long now = System.currentTimeMillis();
        List<Long> recent = new ArrayList<>();
        for (String line : Store.readText(store.restarts(), 2048).split("\n")) {
            try {
                long t = Long.parseLong(line.trim());
                if (now - t < 120000) recent.add(t);
            } catch (NumberFormatException ignored) {
                // empty or damaged line
            }
        }
        if (recent.size() >= 3) return false;
        recent.add(now);
        StringBuilder sb = new StringBuilder();
        for (Long t : recent) sb.append(t).append('\n');
        Store.writeText(store.restarts(), sb.toString());
        return true;
    }

    // ------------------------------------------------------------------------------------------- watching
    private final Runnable monitor = new Runnable() {
        @Override
        public void run() {
            if (finishing) return;
            ticks++;
            Status s = Status.read(store.status());
            if (s != null && ("stopped".equals(s.state) || "error".equals(s.state))) {
                finish();
                return;
            }
            if (s != null && "running".equals(s.state)) {
                notifyText(stopRequested ? getString(R.string.notif_stopping) : getString(R.string.notif_running, s.wsPort, s.webPort));
            } else if (stopRequested) {
                notifyText(getString(R.string.notif_stopping));
            }
            if ((s == null || "starting".equals(s.state)) && System.currentTimeMillis() - beganAt > START_TIMEOUT_MS) {
                fail("start_timeout", "");
                return;
            }
            if (ticks % 25 == 0) refreshLan(); // Wi-Fi / hotspot can change while the Bridge runs
            handler.postDelayed(this, MONITOR_MS);
        }
    };

    private void onNodeEnded(int code, Throwable error) {
        if (finishing) return;
        Status s = Status.read(store.status());
        if (s != null && ("stopped".equals(s.state) || "error".equals(s.state))) {
            finish();
            return;
        }
        if (error instanceof LinkageError) {
            fail("native_load", String.valueOf(error.getMessage()));
        } else {
            fail("node_exited", "exit code " + code + (error == null ? "" : ": " + error));
        }
    }

    // ------------------------------------------------------------------------------------------- stop
    private void requestStop() {
        store.setDesired(false); // first: a restart by Android must not bring it back
        if (!begun) { // nothing runs in this process
            stopSelf();
            return;
        }
        if (finishing || stopRequested) return;
        stopRequested = true;
        store.requestStop();
        notifyText(getString(R.string.notif_stopping));
        handler.postDelayed(new Runnable() {
            @Override
            public void run() {
                finish(); // the Bridge did not answer in time: end the process anyway
            }
        }, STOP_GRACE_MS);
    }

    private void fail(String code, String message) {
        Status.writeError(store, code, message);
        finish();
    }

    /** Ends everything, including the process: Node.js cannot be shut down and started again inside the same process. */
    private void finish() {
        if (finishing) return;
        finishing = true;
        handler.removeCallbacksAndMessages(null);
        store.setDesired(false);
        releaseLocks();
        try {
            stopForeground(true);
        } catch (Throwable ignored) {
            // already gone
        }
        stopSelf();
        handler.postDelayed(new Runnable() {
            @Override
            public void run() {
                Process.killProcess(Process.myPid());
            }
        }, KILL_DELAY_MS);
    }

    // ------------------------------------------------------------------------------------------- notification, locks, network
    private void createChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, getString(R.string.channel_name), NotificationManager.IMPORTANCE_LOW);
        ch.setDescription(getString(R.string.channel_desc));
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    private Notification buildNotification(String text) {
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openPi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Intent stop = new Intent(this, BridgeService.class).setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 1, stop, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CHANNEL_ID) : new Notification.Builder(this);
        b.setSmallIcon(R.drawable.ic_stat_bridge)
                .setContentTitle(getString(R.string.app_name))
                .setContentText(text)
                .setContentIntent(openPi)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_stat_bridge), getString(R.string.notif_stop), stopPi).build());
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_LOW);
        return b.build();
    }

    private boolean enterForeground(String text) {
        try {
            Notification n = buildNotification(text);
            lastNotification = text;
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTIFICATION_ID, n);
            }
            return true;
        } catch (Throwable e) {
            return false;
        }
    }

    private void notifyText(String text) {
        if (text.equals(lastNotification)) return;
        lastNotification = text;
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIFICATION_ID, buildNotification(text));
        } catch (Throwable ignored) {
            // without the notification permission Android simply does not show it
        }
    }

    @SuppressWarnings("deprecation")
    private void acquireLocks() {
        if (!prefs.keepAwake()) return;
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "tysc:bridge");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire();
            }
        } catch (Throwable ignored) {
            // the Bridge still runs, only the screen-off protection is missing
        }
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
            if (wm != null) {
                wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "tysc:bridge");
                wifiLock.setReferenceCounted(false);
                wifiLock.acquire();
            }
        } catch (Throwable ignored) {
            // same as above
        }
    }

    private void releaseLocks() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Throwable ignored) {
            // nothing to do
        }
        try {
            if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        } catch (Throwable ignored) {
            // nothing to do
        }
    }

    private synchronized void refreshLan() {
        StringBuilder sb = new StringBuilder();
        for (String ip : Net.lanIps(this)) sb.append(ip).append('\n');
        String text = sb.toString();
        if (!text.equals(lastLan) && Store.writeText(store.lanIps(), text)) lastLan = text;
    }
}
