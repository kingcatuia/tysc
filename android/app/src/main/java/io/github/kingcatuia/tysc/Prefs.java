package io.github.kingcatuia.tysc;

import android.content.Context;
import android.content.SharedPreferences;

/** Launch options of the app. They are passed to the Bridge as command line flags every time it starts. */
final class Prefs {
    static final int DEFAULT_WS_PORT = 19131;
    static final int DEFAULT_WEB_PORT = 8787;

    private final SharedPreferences sp;

    Prefs(Context context) {
        sp = context.getSharedPreferences("tysc", Context.MODE_PRIVATE);
    }

    String lang() {
        String v = sp.getString("lang", "");
        return "vi".equals(v) || "en".equals(v) ? v : Lang.deviceDefault();
    }

    /** Milliseconds since the language was last changed inside this app (the Bridge may still report the old one for a moment). */
    long langAgeMs() {
        return System.currentTimeMillis() - sp.getLong("langStamp", 0);
    }

    void setLang(String lang) {
        sp.edit().putString("lang", lang).putLong("langStamp", System.currentTimeMillis()).commit();
    }

    /** Adopts the language reported by the Bridge (changed in the Dashboard) without restarting the "recently changed" clock. */
    void adoptLang(String lang) {
        sp.edit().putString("lang", lang).commit();
    }

    int wsPort() {
        return sp.getInt("wsPort", DEFAULT_WS_PORT);
    }

    int webPort() {
        return sp.getInt("webPort", DEFAULT_WEB_PORT);
    }

    boolean lan() {
        return sp.getBoolean("lan", false);
    }

    String token() {
        return sp.getString("token", "");
    }

    boolean keepAwake() {
        return sp.getBoolean("keepAwake", true);
    }

    /** commit(), not apply(): the service runs in another process and reads these values right after a start. */
    void saveServer(int wsPort, int webPort, boolean lan, String token, boolean keepAwake) {
        sp.edit()
                .putInt("wsPort", wsPort)
                .putInt("webPort", webPort)
                .putBoolean("lan", lan)
                .putString("token", token)
                .putBoolean("keepAwake", keepAwake)
                .commit();
    }
}
