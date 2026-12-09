package io.github.kingcatuia.tysc;

import java.io.File;
import org.json.JSONException;
import org.json.JSONObject;

/** run/status.json: written by bridge/src/android.js (and by the service for problems that happen before Node.js runs). */
final class Status {
    final String state; // starting | running | stopping | stopped | error
    final String code;
    final String message;
    final String node;
    final String arch;
    final String which; // "ws" | "web" (port problems)
    final String errno;
    final int wsPort;
    final int webPort;
    final int port;
    final boolean lan;

    private Status(JSONObject j) {
        state = j.optString("state", "");
        code = j.optString("code", "");
        message = j.optString("message", "");
        node = j.optString("node", "");
        arch = j.optString("arch", "");
        which = j.optString("which", "");
        errno = j.optString("errno", "");
        wsPort = j.optInt("wsPort", 0);
        webPort = j.optInt("webPort", 0);
        port = j.optInt("port", 0);
        lan = j.optBoolean("lan", false);
    }

    /** Null when the file does not exist or is not readable yet. */
    static Status read(File f) {
        String t = Store.readText(f, 16384);
        if (t.isEmpty()) return null;
        try {
            return new Status(new JSONObject(t));
        } catch (JSONException e) {
            return null;
        }
    }

    static void writeError(Store store, String code, String message) {
        try {
            JSONObject j = new JSONObject();
            j.put("state", "error");
            j.put("code", code);
            j.put("message", message == null ? "" : message);
            j.put("updatedAt", System.currentTimeMillis());
            Store.writeText(store.status(), j.toString());
        } catch (JSONException ignored) {
            // cannot happen for these values
        }
    }
}
