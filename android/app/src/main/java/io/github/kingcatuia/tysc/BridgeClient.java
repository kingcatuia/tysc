package io.github.kingcatuia.tysc;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** Talks to the dashboard server of the Bridge on this phone (127.0.0.1): the same JSON API the web Dashboard uses. */
final class BridgeClient {
    private BridgeClient() {}

    /** GET /api/state. Null when the Bridge does not answer (not running yet) or the answer is not from a Bridge. */
    static JSONObject state(int port, String token) {
        JSONObject j = request("GET", port, token, "/api/state", null);
        return j != null && j.optBoolean("ok", false) && j.has("minecraft") ? j : null;
    }

    /** POST with the headers the Bridge requires against cross-site requests. Returns true on HTTP 200. */
    static boolean post(int port, String token, String path, String json) {
        return request("POST", port, token, path, json) != null;
    }

    private static JSONObject request(String method, int port, String token, String path, String body) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL("http://127.0.0.1:" + port + path).openConnection();
            c.setConnectTimeout(700);
            c.setReadTimeout(2000);
            c.setUseCaches(false);
            c.setRequestMethod(method);
            if (token != null && !token.isEmpty()) c.setRequestProperty("x-tysc-token", token);
            if (body != null) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                c.setDoOutput(true);
                c.setRequestProperty("content-type", "application/json");
                c.setRequestProperty("x-tysc", "1");
                c.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = c.getOutputStream()) {
                    out.write(bytes);
                }
            }
            if (c.getResponseCode() != 200) return null;
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[4096];
                int n;
                while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
                return new JSONObject(buf.toString("UTF-8"));
            }
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }
}
