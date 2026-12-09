package io.github.kingcatuia.tysc;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.RadioButton;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import org.json.JSONException;
import org.json.JSONObject;

/** Launch options of the Bridge (ports, LAN access, token, language, background behaviour) and the configuration file. */
public class SettingsActivity extends Activity {
    private static final int REQ_EXPORT = 11;
    private static final int REQ_IMPORT = 12;
    private static final int MAX_CONFIG_BYTES = 256 * 1024;

    private Prefs prefs;
    private Store store;
    private RadioButton rbVi;
    private RadioButton rbEn;
    private EditText etWs;
    private EditText etWeb;
    private EditText etToken;
    private Switch swLan;
    private Switch swKeep;

    @Override
    protected void attachBaseContext(Context base) {
        super.attachBaseContext(Lang.wrap(base));
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_settings);
        prefs = new Prefs(this);
        store = new Store(this);
        rbVi = (RadioButton) findViewById(R.id.rbVi);
        rbEn = (RadioButton) findViewById(R.id.rbEn);
        etWs = (EditText) findViewById(R.id.etWs);
        etWeb = (EditText) findViewById(R.id.etWeb);
        etToken = (EditText) findViewById(R.id.etToken);
        swLan = (Switch) findViewById(R.id.swLan);
        swKeep = (Switch) findViewById(R.id.swKeep);

        boolean vi = "vi".equals(prefs.lang());
        rbVi.setChecked(vi);
        rbEn.setChecked(!vi);
        etWs.setText(String.valueOf(prefs.wsPort()));
        etWeb.setText(String.valueOf(prefs.webPort()));
        etToken.setText(prefs.token());
        swLan.setChecked(prefs.lan());
        swKeep.setChecked(prefs.keepAwake());
        ((TextView) findViewById(R.id.cfgPath)).setText(store.config().getAbsolutePath());

        findViewById(R.id.btnGenerate).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                etToken.setText(randomToken());
            }
        });
        findViewById(R.id.btnSave).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                save();
            }
        });
        findViewById(R.id.btnExport).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                startExport();
            }
        });
        findViewById(R.id.btnImport).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                startImport();
            }
        });
        findViewById(R.id.btnReset).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                confirmReset();
            }
        });
    }

    // ------------------------------------------------------------------------------------------- save
    private void save() {
        Integer ws = parsePort(etWs.getText().toString());
        Integer web = parsePort(etWeb.getText().toString());
        if (ws == null || web == null) {
            toast(getString(R.string.err_port_range));
            return;
        }
        if (ws.equals(web)) {
            toast(getString(R.string.err_ports_equal));
            return;
        }
        String token = etToken.getText().toString().trim();
        if (!token.isEmpty() && !token.matches("[A-Za-z0-9._~-]{4,64}")) {
            toast(getString(R.string.err_token));
            return;
        }
        boolean lan = swLan.isChecked();
        if (lan && token.isEmpty()) {
            token = randomToken();
            etToken.setText(token);
            toast(getString(R.string.token_generated));
        }
        String lang = rbEn.isChecked() ? "en" : "vi";
        boolean langChanged = !lang.equals(prefs.lang());
        boolean running = isBridgeBusy();
        final int apiPort = currentWebPort();
        final String apiToken = prefs.token();

        prefs.saveServer(ws, web, lan, token, swKeep.isChecked());
        if (langChanged) {
            prefs.setLang(lang);
            if (running) { // the running Bridge follows the language at once (it keeps it in its configuration file)
                final String body = "{\"lang\":\"" + lang + "\"}";
                new Thread(new Runnable() {
                    @Override
                    public void run() {
                        BridgeClient.post(apiPort, apiToken, "/api/config", body);
                    }
                }).start();
            }
        }
        toast(getString(running ? R.string.saved_restart : R.string.saved));
        if (langChanged) recreate();
    }

    private static Integer parsePort(String text) {
        try {
            int n = Integer.parseInt(text.trim());
            return n >= 1024 && n <= 65535 ? Integer.valueOf(n) : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static String randomToken() {
        byte[] b = new byte[9];
        new SecureRandom().nextBytes(b);
        return Base64.encodeToString(b, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    private boolean isBridgeBusy() {
        return Store.nodeProcessAlive(this) || store.wantRunning();
    }

    private int currentWebPort() {
        Status st = Status.read(store.status());
        return st != null && st.webPort > 0 ? st.webPort : prefs.webPort();
    }

    // ------------------------------------------------------------------------------------------- configuration file
    private void startExport() {
        if (!store.config().isFile()) {
            toast(getString(R.string.config_none));
            return;
        }
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("application/json");
        i.putExtra(Intent.EXTRA_TITLE, "tysc-bridge.config.json");
        startActivityForResult(i, REQ_EXPORT);
    }

    private void startImport() {
        if (isBridgeBusy()) {
            toast(getString(R.string.config_stop_first));
            return;
        }
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        startActivityForResult(i, REQ_IMPORT);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (resultCode != RESULT_OK || data == null || data.getData() == null) return;
        if (requestCode == REQ_EXPORT) doExport(data.getData());
        else if (requestCode == REQ_IMPORT) doImport(data.getData());
    }

    private void doExport(Uri uri) {
        try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
            if (out == null) throw new IOException("no stream");
            out.write(Store.readText(store.config(), MAX_CONFIG_BYTES).getBytes(StandardCharsets.UTF_8));
            toast(getString(R.string.export_ok));
        } catch (Exception e) {
            toast(getString(R.string.export_failed, String.valueOf(e.getMessage())));
        }
    }

    private void doImport(Uri uri) {
        if (isBridgeBusy()) {
            toast(getString(R.string.config_stop_first));
            return;
        }
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            if (in == null) throw new IOException("no stream");
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            int total = 0;
            int n;
            while ((n = in.read(chunk)) > 0) {
                total += n;
                if (total > MAX_CONFIG_BYTES) throw new IOException("too large");
                buf.write(chunk, 0, n);
            }
            String text = buf.toString("UTF-8");
            if (text.startsWith("﻿")) text = text.substring(1);
            new JSONObject(text); // must be a JSON object; the Bridge validates every value again when it loads the file
            store.dataDir.mkdirs();
            if (!Store.writeText(store.config(), text)) throw new IOException("cannot write the file");
            toast(getString(R.string.import_ok));
        } catch (JSONException e) {
            toast(getString(R.string.import_bad));
        } catch (Exception e) {
            toast(getString(R.string.import_failed, String.valueOf(e.getMessage())));
        }
    }

    private void confirmReset() {
        if (isBridgeBusy()) {
            toast(getString(R.string.config_stop_first));
            return;
        }
        new AlertDialog.Builder(this)
                .setMessage(R.string.reset_confirm)
                .setNegativeButton(R.string.btn_cancel, null)
                .setPositiveButton(R.string.btn_delete, new DialogInterface.OnClickListener() {
                    @Override
                    public void onClick(DialogInterface dialog, int which) {
                        File c = store.config();
                        //noinspection ResultOfMethodCallIgnored
                        c.delete();
                        //noinspection ResultOfMethodCallIgnored
                        new File(c.getPath() + ".bad").delete();
                        //noinspection ResultOfMethodCallIgnored
                        new File(c.getPath() + ".tmp").delete();
                        toast(getString(R.string.reset_ok));
                    }
                })
                .show();
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show();
    }
}
