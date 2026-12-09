// Simulation of the Android launcher (src/android.js) on the desktop: it runs the real Bridge and talks to a fake "Android app" through
// the run directory. This is NOT a test on a phone; it proves the file protocol and the shutdown / error handling of the launcher.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { RUN_FILES, createConsoleWriter, probePort, runAndroid } from '../src/android.js';
import { waitFor } from './helpers.js';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tysc-android-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = join(dir, 'run');
  const config = join(dir, 'data', 'tysc-bridge.config.json');
  const exits = [];
  const printed = [];
  const readStatus = () => {
    try {
      return JSON.parse(readFileSync(join(run, RUN_FILES.status), 'utf8'));
    } catch {
      return null;
    }
  };
  const launch = (extraArgs = [], extra = {}) =>
    runAndroid({
      argv: ['--config', config, '--port', '0', '--web-port', '0', '--lang', 'en', ...extraArgs],
      env: { TYSC_RUN_DIR: run },
      exit: (code) => exits.push(code),
      print: (l) => printed.push(l),
      installSignals: false,
      pollMs: 15,
      stopTimeoutMs: 1500,
      exitDelayMs: 0,
      ...extra,
    });
  return { dir, run, config, exits, printed, readStatus, launch };
}

const getJson = (port, path) =>
  new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(body) }));
    }).on('error', reject);
  });

const connectable = (port) =>
  new Promise((resolve) => {
    const s = net.connect({ port, host: '127.0.0.1' }, () => {
      s.destroy();
      resolve(true);
    });
    s.on('error', () => resolve(false));
  });

test('android launcher: starts the real Bridge, reports status, stops on the stop file', async (t) => {
  const s = setup(t);
  const r = await s.launch();
  assert.ok(r, 'the Bridge started');
  t.after(() => r.shutdown());

  const st = s.readStatus();
  assert.equal(st.state, 'running');
  assert.ok(st.wsPort > 0 && st.webPort > 0, JSON.stringify(st));
  assert.equal(st.lan, false);
  assert.equal(st.pid, process.pid);
  assert.match(st.node, /^v\d+\./);

  // first start of the app: configuration file created, platforms connect automatically, language from --lang
  const cfg = JSON.parse(readFileSync(s.config, 'utf8'));
  assert.equal(cfg.autostart, true);
  assert.equal(cfg.lang, 'en');
  assert.equal(cfg.platforms.twitch.channel, '', 'never joins anybody by itself');

  // the dashboard API answers, like the WebView of the app will see it
  const api = await getJson(st.webPort, '/api/state');
  assert.equal(api.status, 200);
  assert.equal(api.json.app.lang, 'en');
  assert.equal(api.json.minecraft.listening, true);

  // a fake Minecraft can connect to the WebSocket port
  const ws = new WebSocket(`ws://127.0.0.1:${st.wsPort}`);
  const first = await new Promise((resolve, reject) => {
    ws.once('message', (d) => resolve(JSON.parse(String(d))));
    ws.once('error', reject);
  });
  assert.equal(first.header.messagePurpose, 'subscribe');
  ws.close();

  // the app asks for a stop
  assert.deepEqual(s.exits, []);
  writeFileSync(join(s.run, RUN_FILES.stop), '1');
  await waitFor(() => s.readStatus()?.state === 'stopped', 4000, 'stopped status');
  await waitFor(() => s.exits.length > 0, 2000, 'process exit request');
  assert.deepEqual(s.exits, [0]);
  assert.equal(await connectable(st.wsPort), false, 'WebSocket port closed');
  assert.equal(await connectable(st.webPort), false, 'dashboard port closed');
  assert.ok(statSync(join(s.run, RUN_FILES.console)).size > 0, 'console file written');
  assert.match(readFileSync(join(s.run, RUN_FILES.console), 'utf8'), /Android launcher: Node v/);
});

test('android launcher: a stop request that arrived while it was starting is honoured', async (t) => {
  const s = setup(t);
  mkdirSync(s.run, { recursive: true });
  writeFileSync(join(s.run, RUN_FILES.stop), '1');
  const r = await s.launch();
  assert.ok(r);
  await waitFor(() => s.readStatus()?.state === 'stopped', 4000, 'stopped status');
});

test('android launcher: a port that is already in use gives a clear status and no restart', async (t) => {
  const s = setup(t);
  const blocker = net.createServer();
  await new Promise((r) => blocker.listen(0, '0.0.0.0', r));
  t.after(() => new Promise((r) => blocker.close(r)));
  const busy = blocker.address().port;

  assert.equal(await probePort(busy, '0.0.0.0'), 'EADDRINUSE');
  const r = await s.launch(['--port', String(busy)]);
  assert.equal(r, null);
  const st = s.readStatus();
  assert.equal(st.state, 'error');
  assert.equal(st.code, 'port_in_use');
  assert.equal(st.which, 'ws');
  assert.equal(st.port, busy);
  assert.equal(readFileSync(join(s.run, RUN_FILES.desired), 'utf8'), 'stopped', 'Android must not restart a service that cannot start');
  await waitFor(() => s.exits.length > 0, 2000, 'exit request');
  assert.deepEqual(s.exits, [1]);

  // the dashboard port is checked as well
  const s2 = setup(t);
  const r2 = await s2.launch(['--web-port', String(busy)], { env: { TYSC_RUN_DIR: s2.run } });
  assert.equal(r2, null);
  assert.equal(s2.readStatus().which, 'web');
});

test('android launcher: bad arguments, missing run directory', async (t) => {
  const s = setup(t);
  assert.equal(await s.launch(['--no-such-flag']), null);
  const st = s.readStatus();
  assert.equal(st.state, 'error');
  assert.equal(st.code, 'bad_args');
  assert.match(st.message, /--no-such-flag/);

  const exits = [];
  const printed = [];
  assert.equal(await runAndroid({ argv: [], env: {}, exit: (c) => exits.push(c), print: (l) => printed.push(l) }), null);
  assert.deepEqual(exits, [2]);
  assert.match(printed.join('\n'), /TYSC_RUN_DIR/);
});

test('android launcher: --lan with a token is passed to the Bridge (dashboard needs the token)', async (t) => {
  const s = setup(t);
  const r = await s.launch(['--lan', '--token', 'abc12345']);
  assert.ok(r);
  t.after(() => r.shutdown());
  const st = s.readStatus();
  assert.equal(st.lan, true);
  const denied = await getJson(st.webPort, '/api/state');
  assert.equal(denied.status, 401);
  const ok = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: st.webPort, path: '/api/state?token=abc12345' }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject);
  });
  assert.equal(ok, 200);
});

test('console file: appended and trimmed to the newest part when it grows too large', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'tysc-console-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'console.log');
  const write = createConsoleWriter(file);
  const line = 'x'.repeat(99);
  for (let i = 0; i < 3000; i++) write(`${String(i).padStart(5, '0')} ${line}`);
  const size = statSync(file).size;
  assert.ok(size < 200 * 1024 + 200, 'size ' + size);
  assert.ok(size > 50 * 1024, 'size ' + size);
  const text = readFileSync(file, 'utf8');
  assert.match(text.split('\n')[0], /^\d{5} x+$/, 'starts at a line boundary');
  assert.ok(text.trimEnd().endsWith(`02999 ${line}`), 'newest line kept');
  assert.equal(existsSync(file + '.tmp'), false);
});
