package io.github.kingcatuia.tysc;

import android.app.ActivityManager;
import android.content.Context;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Places in the private storage of the app and the small files shared by the app and the Node.js side (bridge/src/android.js):
 * run/stop, run/status.json, run/desired, run/console.log, run/lan-ips.txt.
 */
final class Store {
    final File nodeDir;
    final File dataDir;
    final File runDir;

    Store(Context context) {
        File root = context.getFilesDir();
        nodeDir = new File(root, "node");
        dataDir = new File(root, "data");
        runDir = new File(root, "run");
        dataDir.mkdirs();
        runDir.mkdirs();
    }

    File config() {
        return new File(dataDir, "tysc-bridge.config.json");
    }

    File entry() {
        return new File(nodeDir, "src/android.js");
    }

    File status() {
        return new File(runDir, "status.json");
    }

    File stopFlag() {
        return new File(runDir, "stop");
    }

    File desired() {
        return new File(runDir, "desired");
    }

    File console() {
        return new File(runDir, "console.log");
    }

    File lanIps() {
        return new File(runDir, "lan-ips.txt");
    }

    File restarts() {
        return new File(runDir, "restarts.log");
    }

    // ------------------------------------------------------------------------------------------- desired state
    /** "Should the Bridge be running?" Survives the death of the service process: Android restarts a killed service only when true. */
    void setDesired(boolean running) {
        writeText(desired(), running ? "running " + System.currentTimeMillis() : "stopped");
    }

    boolean wantRunning() {
        return readText(desired(), 100).startsWith("running");
    }

    /** When the Bridge was last asked to start (milliseconds since 1970), 0 when it is not wanted. */
    long desiredSince() {
        String t = readText(desired(), 100).trim();
        int i = t.indexOf(' ');
        if (!t.startsWith("running") || i < 0) return 0;
        try {
            return Long.parseLong(t.substring(i + 1).trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    void requestStop() {
        writeText(stopFlag(), String.valueOf(System.currentTimeMillis()));
    }

    // ------------------------------------------------------------------------------------------- files
    static String readText(File f, int maxBytes) {
        try (InputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int total = 0;
            int n;
            while (total < maxBytes && (n = in.read(buf)) > 0) {
                int take = Math.min(n, maxBytes - total);
                out.write(buf, 0, take);
                total += take;
            }
            return out.toString("UTF-8");
        } catch (IOException e) {
            return "";
        }
    }

    /** The last maxBytes of a text file, starting at a line boundary. */
    static String readTail(File f, int maxBytes) {
        try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
            long len = raf.length();
            long start = Math.max(0, len - maxBytes);
            raf.seek(start);
            byte[] b = new byte[(int) (len - start)];
            raf.readFully(b);
            String s = new String(b, StandardCharsets.UTF_8);
            if (start > 0) {
                int nl = s.indexOf('\n');
                if (nl >= 0) s = s.substring(nl + 1);
            }
            return s;
        } catch (IOException e) {
            return "";
        }
    }

    /** Atomic write (temp file + rename): the other process never sees half a file. */
    static boolean writeText(File f, String text) {
        File tmp = new File(f.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(text.getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            return false;
        }
        return tmp.renameTo(f);
    }

    static void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        File[] children = f.isDirectory() ? f.listFiles() : null;
        if (children != null) {
            for (File c : children) deleteRecursive(c);
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    // ------------------------------------------------------------------------------------------- processes
    /** True while the process of the Bridge (":node") exists. */
    static boolean nodeProcessAlive(Context c) {
        try {
            ActivityManager am = (ActivityManager) c.getSystemService(Context.ACTIVITY_SERVICE);
            if (am == null) return false;
            List<ActivityManager.RunningAppProcessInfo> list = am.getRunningAppProcesses();
            if (list == null) return false;
            String name = c.getPackageName() + ":node";
            for (ActivityManager.RunningAppProcessInfo p : list) {
                if (name.equals(p.processName)) return true;
            }
        } catch (Throwable ignored) {
            // treated as "not running"; the status requests to the Bridge decide in that case
        }
        return false;
    }
}
