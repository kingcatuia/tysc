#!/usr/bin/env node
// Take Your Stream Chat Bridge - entry point.
// Original Java mod: ijustseen. Bedrock port: King Cat Uia. License: MIT (see LICENSE / NOTICE).
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseCliArgs } from './cli.js';
import { DEFAULT_CONFIG_FILE, loadConfig, saveConfig } from './config.js';
import { startDemo } from './demo.js';
import { SevenTv } from './emotes.js';
import { Hub } from './hub.js';
import { guessLang, t } from './i18n.js';
import { Logger } from './log.js';
import { MinecraftServer } from './minecraft.js';
import { lanAddresses } from './netinfo.js';
import { openBrowser } from './open.js';
import { WebServer, newToken } from './web.js';

const HERE = dirname(fileURLToPath(import.meta.url));

export function readVersion() {
  try {
    return JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8')).version ?? '1.0.0';
  } catch {
    return '1.0.0';
  }
}

/**
 * Starts the whole Bridge. Returns handles for tests; the CLI calls it with the real process arguments.
 * @param {string[]} argv
 * @param {{out?: (line: string) => void, opener?: (url: string) => void, installSignals?: boolean, env?: Record<string, string | undefined>, cwd?: string, sink?: ((line: string) => void) | null}} [io]
 * @returns {Promise<null | {hub: Hub, mc: MinecraftServer, web: WebServer, logger: Logger, config: any, stop: () => Promise<void>, exitCode?: number}>}
 */
export async function main(argv, io = {}) {
  const out = io.out ?? ((/** @type {string} */ l) => console.log(l));
  const env = io.env ?? process.env;
  const cwd = io.cwd ?? process.cwd();
  const version = readVersion();
  const earlyLang = guessLang(env);

  if (Number(process.versions.node.split('.')[0]) < 18) {
    out(t(earlyLang, 'start.node_old', process.versions.node));
    process.exitCode = 1;
    return null;
  }
  const parsed = parseCliArgs(argv);
  if (!parsed.ok) {
    out(t(earlyLang, parsed.key, ...parsed.args));
    process.exitCode = 2;
    return null;
  }
  const cli = parsed.opts;
  if (cli.version) {
    out(version);
    return null;
  }

  const file = resolve(cwd, cli.config ?? DEFAULT_CONFIG_FILE);
  const loaded = loadConfig(file);
  const original = JSON.parse(JSON.stringify(loaded.config));
  const config = loaded.config;
  if (cli.lang) config.lang = cli.lang;
  else if (!loaded.exists) config.lang = earlyLang;
  const lang = config.lang;
  if (cli.help) {
    out(t(lang, 'cli.help'));
    return null;
  }
  if (cli.port !== undefined) config.minecraft.port = cli.port;
  if (cli.webPort !== undefined) config.web.port = cli.webPort;
  if (cli.lan) config.web.lan = true;
  let generated = false;
  if (cli.token) config.web.token = cli.token;
  if (config.web.lan && !config.web.token) {
    config.web.token = newToken();
    generated = true;
  }
  if (cli.autostart === false) config.autostart = false;

  const logger = new Logger({ level: cli.verbose ? 'debug' : 'info', sink: io.sink === undefined ? undefined : io.sink });
  out(`${t(lang, 'app.name')} ${version}`);
  out(t(lang, 'app.tagline'));
  out(t(lang, 'credits.original'));
  out(t(lang, 'credits.port'));
  out('');
  out(t(lang, 'start.config', file));
  if (loaded.error) logger.warn('config', t(lang, 'start.config_bad', loaded.error, loaded.backup ?? ''));

  /** Overrides given on the command line are not written back to the config file. */
  const persist = (/** @type {any} */ c) => {
    const copy = JSON.parse(JSON.stringify(c));
    if (cli.port !== undefined) copy.minecraft.port = original.minecraft.port;
    if (cli.webPort !== undefined) copy.web.port = original.web.port;
    copy.web.lan = original.web.lan;
    copy.web.token = original.web.token;
    const r = saveConfig(file, copy);
    if (!r.ok) logger.warn('config', r.error);
  };

  const emotes = new SevenTv({ logger });
  const hub = new Hub({ config, logger, emotes, onConfigChange: persist });
  const mc = new MinecraftServer({ hub, logger, version });
  let html = '';
  try {
    html = readFileSync(join(HERE, '..', 'web', 'index.html'), 'utf8');
  } catch (e) {
    logger.error('web', `web/index.html: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
    return null;
  }
  const web = new WebServer({ hub, minecraft: mc, logger, html, version, token: config.web.token, lan: config.web.lan });

  /** @param {string} what @param {number} port @param {unknown} e */
  const listenFailed = (what, port, e) => {
    const code = /** @type {any} */ (e)?.code;
    if (code === 'EADDRINUSE') out(t(lang, 'err.port_in_use', port, what === 'mc' ? '--port' : '--web-port'));
    else out(t(lang, 'err.listen', port, e instanceof Error ? e.message : String(e)));
    process.exitCode = 1;
  };

  let mcAddr;
  let webAddr;
  try {
    mcAddr = await mc.start();
  } catch (e) {
    listenFailed('mc', config.minecraft.port, e);
    hub.shutdown();
    return null;
  }
  try {
    webAddr = await web.start({ port: config.web.port });
  } catch (e) {
    listenFailed('web', config.web.port, e);
    await mc.stop();
    hub.shutdown();
    return null;
  }

  if (!loaded.exists) persist(config);

  const suffix = config.web.token ? `/?token=${config.web.token}` : '/';
  const dashboardUrl = `http://127.0.0.1:${webAddr.port}${suffix}`;
  out(t(lang, 'start.dashboard', dashboardUrl));
  const ips = lanAddresses();
  if (config.web.lan) {
    for (const ip of ips) out(t(lang, 'start.dashboard_lan', `http://${ip}:${webAddr.port}${suffix}`));
    out(t(lang, 'start.token', config.web.token));
    if (generated) out(t(lang, 'cli.lan_token_generated'));
  }
  out('');
  if (ips.length) for (const ip of ips) out(t(lang, 'start.connect', `ws://${ip}:${mcAddr.port}`));
  out(t(lang, 'start.connect', `ws://127.0.0.1:${mcAddr.port}`) + '   (' + (lang === 'en' ? 'same device' : 'cùng thiết bị') + ')');
  out(t(lang, 'start.connect_hint'));
  out(t(lang, 'start.waiting', mcAddr.host === '0.0.0.0' ? '0.0.0.0' : mcAddr.host, mcAddr.port));

  /** @type {null | (() => void)} */
  let stopDemo = null;
  if (cli.demo) {
    out(t(lang, 'start.demo'));
    stopDemo = startDemo(hub);
  }
  if (config.autostart) {
    out(t(lang, 'start.autostart'));
    void hub.start();
  } else out(t(lang, 'start.idle'));
  out(t(lang, 'start.ready'));
  if (cli.open) (io.opener ?? openBrowser)(dashboardUrl);

  let stopping = null;
  const stop = () => {
    stopping ??= (async () => {
      out(t(hub.lang, 'stop.bye'));
      stopDemo?.();
      hub.shutdown();
      await mc.stop();
      await web.stop();
    })();
    return stopping;
  };

  if (io.installSignals !== false) {
    const quit = () => {
      void stop().finally(() => process.exit(0));
      setTimeout(() => process.exit(0), 3000).unref();
    };
    process.on('SIGINT', quit);
    process.on('SIGTERM', quit);
    process.on('unhandledRejection', (e) => logger.error('process', `unhandled rejection: ${e instanceof Error ? e.message : e}`));
    process.on('uncaughtException', (e) => logger.error('process', `uncaught exception: ${e instanceof Error ? e.stack ?? e.message : e}`));
  }
  return { hub, mc, web, logger, config, stop };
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
  main(process.argv.slice(2)).catch((e) => {
    console.error(t(guessLang(), 'err.fatal', e instanceof Error ? e.message : String(e)));
    process.exit(1);
  });
}

export { existsSync };
