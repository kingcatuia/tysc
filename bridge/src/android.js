#!/usr/bin/env node
// Android launcher: runs the normal Bridge (src/index.js) inside the embedded Node.js of the Android app (see android/README.md).
// It is only started by that app; PC and Termux keep using src/index.js. The Java side and this file talk through small files in
// the directory given by the environment variable TYSC_RUN_DIR:
//   stop         created by the app = "shut down now"
//   status.json  written here: {state: starting | running | stopping | stopped | error, code, message, wsPort, webPort, ...}
//   desired      "running" | "stopped"; set to "stopped" here after a fatal start-up error so that Android does not restart it
//   console.log  console output of the Bridge (size limited)
// All other options are the normal command line flags of the Bridge (--config --port --web-port --lan --token --lang ...).
// Original Java mod: ijustseen. Bedrock port: King Cat Uia. License: MIT (see LICENSE / NOTICE).
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseCliArgs } from './cli.js';
import { DEFAULT_CONFIG_FILE, defaultConfig, saveConfig } from './config.js';
import { main, readVersion } from './index.js';

export const RUN_FILES = Object.freeze({ stop: 'stop', status: 'status.json', desired: 'desired', console: 'console.log' });
const MAX_CONSOLE_BYTES = 200 * 1024;
const KEEP_CONSOLE_BYTES = 100 * 1024;

/** @param {unknown} e */
const errText = (e) => (e instanceof Error ? e.message : String(e));

/** Atomic JSON write (temp file + rename), so the app never reads half a file. @param {string} file @param {unknown} data */
function writeJson(file, data) {
  const tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, file);
}

/**
 * Appends lines to the console file and keeps it small: above 200 KB only the newest 100 KB stay.
 * @param {string} file
 * @returns {(line: string) => void}
 */
export function createConsoleWriter(file) {
  let size = 0;
  try {
    size = statSync(file).size;
  } catch {
    size = 0;
  }
  return (line) => {
    try {
      const text = String(line) + '\n';
      appendFileSync(file, text);
      size += Buffer.byteLength(text);
      if (size > MAX_CONSOLE_BYTES) {
        const buf = readFileSync(file);
        let tail = buf.subarray(Math.max(0, buf.length - KEEP_CONSOLE_BYTES));
        const nl = tail.indexOf(10);
        if (nl >= 0) tail = tail.subarray(nl + 1); // start at a line boundary
        writeFileSync(file, tail);
        size = tail.length;
      }
    } catch {
      /* the console file is a convenience, never a reason to stop the Bridge */
    }
  };
}

/**
 * Checks whether a TCP port can be opened. Resolves to null when it can, otherwise to the error code (e.g. "EADDRINUSE").
 * @param {number} port
 * @param {string} host
 * @returns {Promise<string | null>}
 */
export function probePort(port, host) {
  return new Promise((done) => {
    const srv = net.createServer();
    srv.once('error', (e) => done(/** @type {any} */ (e)?.code ? String(/** @type {any} */ (e).code) : 'ERROR'));
    srv.listen({ port, host, exclusive: true }, () => srv.close(() => done(null)));
  });
}

/**
 * @param {{
 *   argv?: string[], env?: Record<string, string | undefined>, cwd?: string, exit?: (code: number) => void, print?: (line: string) => void,
 *   pollMs?: number, stopTimeoutMs?: number, exitDelayMs?: number, installSignals?: boolean,
 * }} [o] everything but argv/env is for tests
 * @returns {Promise<null | {app: NonNullable<Awaited<ReturnType<typeof main>>>, shutdown: (why?: string) => Promise<void>}>}
 */
export async function runAndroid(o = {}) {
  const env = o.env ?? process.env;
  const argv = o.argv ?? process.argv.slice(2);
  const exit = o.exit ?? ((/** @type {number} */ code) => process.exit(code));
  const print = o.print ?? ((/** @type {string} */ line) => console.log(line));
  const dir = env.TYSC_RUN_DIR ? resolve(env.TYSC_RUN_DIR) : '';
  if (!dir) {
    print('TYSC_RUN_DIR is not set (this launcher is started by the Android app)');
    exit(2);
    return null;
  }
  mkdirSync(dir, { recursive: true });
  const at = (/** @type {string} */ name) => join(dir, name);
  const append = createConsoleWriter(at(RUN_FILES.console));
  /** @type {string[]} */
  const lines = [];
  /** @type {(line: string) => void} */
  const out = (line) => {
    lines.push(line);
    if (lines.length > 40) lines.shift();
    print(line);
    append(line);
  };
  /** @type {(line: string, entry?: any) => void} */
  const sink = (line) => {
    print(line);
    append(line);
  };

  const info = { version: readVersion(), pid: process.pid, node: process.version, arch: process.arch, platform: process.platform, icu: process.versions.icu ?? 'none', startedAt: Date.now() };
  /** @param {string} state @param {Record<string, unknown>} [extra] */
  const status = (state, extra = {}) => {
    try {
      writeJson(at(RUN_FILES.status), { ...info, state, updatedAt: Date.now(), ...extra });
    } catch (e) {
      print('status: ' + errText(e));
    }
  };
  /** Fatal start-up problem: report it, make sure Android does not restart us, leave. @param {string} code @param {Record<string, unknown>} [extra] */
  const fail = (code, extra = {}) => {
    status('error', { code, ...extra, message: extra.message ?? lines.slice(-3).join(' | ') });
    try {
      writeFileSync(at(RUN_FILES.desired), 'stopped');
    } catch {
      /* ignore */
    }
    // the app normally ends this process first; leaving by ourselves is the fallback
    setTimeout(() => exit(1), o.exitDelayMs ?? 2500);
    return null;
  };

  status('starting');
  append(`---- ${new Date().toISOString()} Android launcher: Node ${process.version} ${process.arch} (${process.platform}), ICU ${process.versions.icu ?? 'none'} ----`);

  const parsed = parseCliArgs(argv);
  if (!parsed.ok) return fail('bad_args', { message: `${parsed.key} ${parsed.args.join(' ')}` });
  const cli = parsed.opts;

  // first start: the Android app's "Start" button is the only explicit start action, so the platforms connect automatically
  const configFile = resolve(o.cwd ?? process.cwd(), cli.config ?? DEFAULT_CONFIG_FILE);
  if (!existsSync(configFile)) {
    const r = saveConfig(configFile, { ...defaultConfig(), lang: cli.lang ?? 'vi', autostart: true });
    if (!r.ok) out('config: ' + r.error);
  }

  // clear error for the most common start-up problem (the console text of the Bridge talks about command line flags)
  if (cli.port) {
    const code = await probePort(cli.port, '0.0.0.0');
    if (code) return fail(code === 'EADDRINUSE' ? 'port_in_use' : 'listen_failed', { which: 'ws', port: cli.port, errno: code });
  }
  if (cli.webPort) {
    const code = await probePort(cli.webPort, cli.lan ? '0.0.0.0' : '127.0.0.1');
    if (code) return fail(code === 'EADDRINUSE' ? 'port_in_use' : 'listen_failed', { which: 'web', port: cli.webPort, errno: code });
  }

  /** @type {Awaited<ReturnType<typeof main>>} */
  let app;
  try {
    app = await main(argv, { out, sink, env, cwd: o.cwd, installSignals: o.installSignals });
  } catch (e) {
    return fail('crash', { message: errText(e) });
  }
  if (!app) return fail('start_failed');

  const live = app;
  const ports = () => ({ wsPort: live.mc.getState().port || live.config.minecraft.port, webPort: live.web.port, lan: !!live.config.web.lan });
  status('running', ports());

  /** @type {Promise<void> | null} */
  let stopping = null;
  /** @param {string} [why] */
  const shutdown = (why = 'stop') => {
    stopping ??= (async () => {
      clearInterval(timer);
      status('stopping', { ...ports(), reason: why });
      const force = setTimeout(() => {
        status('stopped', { forced: true });
        exit(0);
      }, o.stopTimeoutMs ?? 4000);
      try {
        await live.stop();
      } catch (e) {
        print('stop: ' + errText(e));
      }
      clearTimeout(force);
      status('stopped');
      // the app ends this process as soon as it sees "stopped"; leaving by ourselves is the fallback
      setTimeout(() => exit(0), o.exitDelayMs ?? 2500);
    })();
    return stopping;
  };
  const timer = setInterval(() => {
    if (existsSync(at(RUN_FILES.stop))) void shutdown('stop-file');
  }, o.pollMs ?? 400);
  if (existsSync(at(RUN_FILES.stop))) void shutdown('stop-file');
  return { app: live, shutdown };
}

/** True when this file is the program being run (not imported by a test). */
function isEntry() {
  try {
    return !!process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (isEntry()) {
  runAndroid().catch((e) => {
    console.error('fatal: ' + errText(e));
    process.exit(1);
  });
}
