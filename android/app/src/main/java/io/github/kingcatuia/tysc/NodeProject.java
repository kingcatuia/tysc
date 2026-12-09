package io.github.kingcatuia.tysc;

import android.content.Context;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/** The Node.js project (Bridge sources + ws + the Android launcher) travels inside the APK as assets/node-project.zip. */
final class NodeProject {
    private NodeProject() {}

    private static final String ASSET = "node-project.zip";

    /** Unpacks the project into the private storage when the app was installed or updated. Safe to call on every start. */
    static synchronized void ensure(Context context, Store store) throws IOException {
        long stamp = 0;
        try {
            stamp = context.getPackageManager().getPackageInfo(context.getPackageName(), 0).lastUpdateTime;
        } catch (Exception ignored) {
            // an unreadable stamp only means "unpack again"
        }
        String want = String.valueOf(stamp);
        File marker = new File(store.nodeDir, ".stamp");
        if (store.entry().isFile() && want.equals(Store.readText(marker, 64).trim())) return;

        File tmp = new File(store.nodeDir.getParentFile(), "node.tmp");
        Store.deleteRecursive(tmp);
        if (!tmp.mkdirs()) throw new IOException("cannot create " + tmp);
        String base = tmp.getCanonicalPath() + File.separator;
        try (ZipInputStream zip = new ZipInputStream(new BufferedInputStream(context.getAssets().open(ASSET)))) {
            byte[] buf = new byte[16384];
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                File out = new File(tmp, entry.getName());
                if (!out.getCanonicalPath().startsWith(base)) throw new IOException("unsafe entry " + entry.getName());
                if (entry.isDirectory()) {
                    out.mkdirs();
                    continue;
                }
                File parent = out.getParentFile();
                if (parent != null) parent.mkdirs();
                try (OutputStream os = new FileOutputStream(out)) {
                    int n;
                    while ((n = zip.read(buf)) > 0) os.write(buf, 0, n);
                }
            }
        }
        if (!new File(tmp, "src/android.js").isFile()) throw new IOException("src/android.js is missing in " + ASSET);
        Store.writeText(new File(tmp, ".stamp"), want);
        Store.deleteRecursive(store.nodeDir);
        if (!tmp.renameTo(store.nodeDir)) throw new IOException("cannot move " + tmp + " to " + store.nodeDir);
    }
}
