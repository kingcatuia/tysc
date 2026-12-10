#!/usr/bin/env node
// Smoke test for a RUNNING Take Your Stream Chat Bridge. It is used by the emulator job of the CI (android/ci/emulator-smoke.sh) and
// works against a desktop Bridge as well. It plays the part of Minecraft: it joins the Bridge's WebSocket server exactly like
// "/connect ws://IP:PORT" does and it talks to the Dashboard's HTTP API. It never contacts a chat platform.
// Exit code 0 = every check passed.
//
//   node smoke_bridge.mjs wait          [--timeout 90]    wait until the Dashboard answers
//   node smoke_bridge.mjs check         [--fresh]         full check (--fresh: the config was just created, so the defaults are checked too)
//   node smoke_bridge.mjs say           [--text TEXT]     send a test message through the Dashboard API
//   node smoke_bridge.mjs config-set    --channel NAME [--platform twitch]
//   node smoke_bridge.mjs config-expect --channel NAME [--platform twitch]
//   node smoke_bridge.mjs down          [--timeout 30]    wait until the Bridge no longer answers (WebSocket and Dashboard)
//   node smoke_bridge.mjs probe-twitch  [--channel twitch] [--seconds 30]   LIVE: connect the Bridge to a public Twitch channel and report (informational)
// Options: --host 127.0.0.1  --ws 19131  --web 8787  --token TOKEN
//
// Original Java mod: ijustseen. Bedrock port: King Cat Uia. License: MIT (see LICENSE / NOTICE).
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
// "ws" is the only dependency of the Bridge; it is installed in ../../bridge/node_modules (npm ci)
const WebSocket = require(process.env.TYSC_WS_MODULE || resolve(here, '../../bridge/node_modules/ws'));

const [cmd = 'help', ...rest] = process.argv.slice(2);
/** @type {Record<string, string>} */
const opt = {};
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (!a.startsWith('--')) continue;
  const next = rest[i + 1];
  opt[a.slice(2)] = next !== undefined && !next.startsWith('--') ? (i++, next) : 'true';
}
const host = opt.host ?? '127.0.0.1';
const wsPort = Number(opt.ws ?? 19131);
const webPort = Number(opt.web ?? 8787);
const token = opt.token ?? '';
const platform = opt.platform ?? 'twitch';

let failed = 0;
/** @param {string} tag @param {string} text */
const line = (tag, text) => console.log(`${tag.padEnd(5)} ${text}`);
/** @param {string} name @param {string} [detail] */
const pass = (name, detail = '') => line('PASS', detail ? `${name} - ${detail}` : name);
/** @param {string} name @param {string} [detail] */
const fail = (name, detail = '') => {
  failed++;
  line('FAIL', detail ? `${name} - ${detail}` : name);
};
/** @param {string} name @param {unknown} cond @param {string} [detail] */
const check = (name, cond, detail = '') => (cond ? pass(name, detail) : fail(name, detail));
/** @param {string} text */
const info = (text) => line('INFO', text);
/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Polls `fn` until it returns something truthy (or `ms` run out). @param {() => any} fn @param {number} ms @param {number} [step] */
async function until(fn, ms, step = 100) {
  const end = Date.now() + ms;
  for (;;) {
    /** @type {any} */
    let v = false;
    try {
      v = await fn();
    } catch {
      v = false;
    }
    if (v) return v;
    if (Date.now() >= end) return false;
    await sleep(step);
  }
}

/** @param {string} path @param {unknown} [body] POST when given */
async function api(path, body) {
  /** @type {Record<string, string>} */
  const headers = {};
  if (token) headers['x-tysc-token'] = token;
  /** @type {RequestInit} */
  const init = { method: body === undefined ? 'GET' : 'POST', headers, signal: AbortSignal.timeout(6000) };
  if (body !== undefined) {
    headers['x-tysc'] = '1';
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const r = await fetch(`http://${host}:${webPort}${path}`, init);
  const text = await r.text();
  /** @type {any} */
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: r.status, text, json };
}

async function httpUp() {
  try {
    return (await api('/api/state')).status === 200;
  } catch {
    return false;
  }
}

/** True when the WebSocket server accepts a connection. (With "adb forward" a plain TCP connect always succeeds, so this talks WebSocket.) @param {number} [ms] */
function wsUp(ms = 4000) {
  return new Promise((done) => {
    let settled = false;
    /** @param {boolean} v */
    const finish = (v) => {
      if (settled) return;
      settled = true;
      try {
        sock.terminate();
      } catch {
        /* ignore */
      }
      done(v);
    };
    const sock = new WebSocket(`ws://${host}:${wsPort}`);
    sock.once('open', () => finish(true));
    sock.once('error', () => finish(false));
    sock.once('close', () => finish(false));
    setTimeout(() => finish(false), ms);
  });
}

/** Joins the Bridge like Minecraft does and answers every command with "success". */
function joinAsMinecraft() {
  return new Promise((resolveJoin, rejectJoin) => {
    const ws = new WebSocket(`ws://${host}:${wsPort}`);
    /** @type {any[]} */
    const frames = [];
    /** @type {string[]} */
    const commands = [];
    const m = {
      frames,
      commands,
      /** @param {string} sender @param {string} message */
      chat(sender, message) {
        ws.send(JSON.stringify({ header: { eventName: 'PlayerMessage', messagePurpose: 'event', version: 1 }, body: { message, sender, type: 'chat', receiver: '' } }));
      },
      close() {
        ws.terminate();
      },
    };
    ws.on('message', (/** @type {any} */ data) => {
      /** @type {any} */
      let f;
      try {
        f = JSON.parse(String(data));
      } catch {
        return;
      }
      frames.push(f);
      if (f?.header?.messagePurpose === 'commandRequest') {
        const text = String(f.body?.commandLine ?? '');
        commands.push(text);
        const body = text.startsWith('scoreboard players list') ? { statusCode: 0, statusMessage: 'No tracked players' } : { statusCode: 0, statusMessage: 'ok' };
        ws.send(JSON.stringify({ header: { requestId: f.header.requestId, messagePurpose: 'commandResponse', version: 1, messageType: 'commandResponse' }, body }));
      }
    });
    ws.once('open', () => resolveJoin(m));
    ws.once('error', rejectJoin);
  });
}

/** Opens the Dashboard's live feed (server-sent events), the source of the chat preview and the log. */
async function openFeed() {
  const ctrl = new AbortController();
  /** @type {Record<string, string>} */
  const headers = token ? { 'x-tysc-token': token } : {};
  const r = await fetch(`http://${host}:${webPort}/api/events`, { headers, signal: ctrl.signal });
  /** @type {{event: string, data: string}[]} */
  const events = [];
  void (async () => {
    const dec = new TextDecoder();
    let buf = '';
    try {
      for await (const chunk of /** @type {any} */ (r.body)) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (event) events.push({ event, data: data ?? '' });
        }
      }
    } catch {
      /* closed or aborted */
    }
  })();
  return { status: r.status, events, close: () => ctrl.abort() };
}

async function cmdWait() {
  const timeout = Number(opt.timeout ?? 90) * 1000;
  const t0 = Date.now();
  const up = await until(httpUp, timeout, 1000);
  if (up) pass('Dashboard answers', `after ${Math.round((Date.now() - t0) / 1000)} s`);
  else fail('Dashboard answers', `no answer on ${host}:${webPort} within ${timeout / 1000} s`);
}

async function cmdCheck() {
  const page = await api('/').catch((e) => ({ status: 0, text: String(e), json: null }));
  check('Dashboard page is served', page.status === 200 && page.text.includes('Take Your Stream Chat'), `HTTP ${page.status}, ${page.text.length} bytes`);

  const st = await api('/api/state');
  const s = st.json;
  check('state API answers', st.status === 200 && s?.ok === true, `HTTP ${st.status}`);
  info(`Bridge ${s?.app?.version ?? '?'}, language ${s?.app?.lang ?? '?'}, LAN ${s?.app?.lan ?? '?'}, token ${s?.app?.auth ? 'on' : 'off'}`);
  check('all four platforms are known', ['twitch', 'youtube', 'kick', 'tiktok'].every((p) => s?.platforms?.[p]), Object.keys(s?.platforms ?? {}).join(', '));
  if (opt.fresh) {
    const tt = s?.platforms?.tiktok;
    check('TikTok gifts and follows are off by default', tt?.gifts === false && tt?.follows === false, `gifts=${tt?.gifts} follows=${tt?.follows}`);
    // same defaults as the original mod: only Twitch is switched on (and it has no channel yet), the others have to be enabled by the user
    check('default platforms: Twitch on, YouTube / Kick / TikTok off', s?.platforms?.twitch?.enabled === true && ['youtube', 'kick', 'tiktok'].every((p) => s?.platforms?.[p]?.enabled === false));
  }
  check('Minecraft WebSocket server is listening', s?.minecraft?.listening === true && s?.minecraft?.port === wsPort, `port ${s?.minecraft?.port}`);
  const local = s?.minecraft?.localCommand;
  check('the /connect command is offered', typeof local === 'string' && local.startsWith('/connect ws://'), String(local));

  const feed = await openFeed();
  check('live feed (server-sent events) opens', feed.status === 200, `HTTP ${feed.status}`);

  const mc = await joinAsMinecraft().catch((e) => {
    fail('Minecraft client connects', String(e?.message ?? e));
    return null;
  });
  if (mc) {
    pass('Minecraft client connects', `ws://${host}:${wsPort}`);
    check('Bridge subscribes to PlayerMessage', await until(() => mc.frames.some((f) => f?.header?.messagePurpose === 'subscribe' && f?.body?.eventName === 'PlayerMessage'), 8000));
    check('Bridge sends scriptevent tysc:hello', await until(() => mc.commands.some((c) => c.startsWith('scriptevent tysc:hello ')), 8000));
    check('Bridge sends the four platform statuses', await until(() => mc.commands.filter((c) => c.startsWith('scriptevent tysc:status ')).length >= 4, 8000));

    const stamp = `TYSC smoke ${Date.now() % 100000}`;
    const r = await api('/api/test', { text: stamp });
    check('test message is accepted by the Dashboard API', r.status === 200 && r.json?.ok === true, `HTTP ${r.status}`);
    check('test message reaches Minecraft as scriptevent tysc:msg', await until(() => mc.commands.some((c) => c.startsWith('scriptevent tysc:msg ') && c.includes(stamp)), 8000));
    check('test message appears in the live feed (chat preview source)', await until(() => feed.events.some((e) => e.event === 'message' && e.data.includes(stamp)), 8000));

    const stamp2 = `in-game ${Date.now() % 100000}`;
    mc.chat('Steve', `!tysc test ${stamp2}`);
    check('in-game "!tysc test" works (add-on to Bridge control path)', await until(() => mc.commands.some((c) => c.startsWith('scriptevent tysc:msg ') && c.includes(stamp2)), 8000));
    await sleep(2500); // the Bridge ignores in-game commands that follow each other too closely (commandGapMs)
    mc.chat('Steve', '!tysc dance');
    check('an unknown in-game command is answered with bad_command', await until(() => mc.commands.some((c) => c.includes('"c":"bad_command"')), 8000));

    mc.close();
    check('Bridge notices that the Minecraft session closed', await until(async () => (await api('/api/state')).json?.minecraft?.connected === false, 10000));
  }
  feed.close();
}

async function cmdSay() {
  const text = opt.text && opt.text !== 'true' ? opt.text : 'TYSC test message';
  const r = await api('/api/test', { text });
  check('test message accepted', r.status === 200 && r.json?.ok === true, `HTTP ${r.status}`);
}

async function cmdConfigSet() {
  if (!opt.channel) return fail('config-set', '--channel is required');
  const r = await api('/api/config', { platforms: { [platform]: { channel: opt.channel, enabled: false } } });
  const got = r.json?.platforms?.[platform]?.channel;
  check(`config saved: ${platform} channel`, r.status === 200 && got === opt.channel, `HTTP ${r.status}, channel is now "${got}"`);
}

async function cmdConfigExpect() {
  if (!opt.channel) return fail('config-expect', '--channel is required');
  const r = await api('/api/state');
  const got = r.json?.platforms?.[platform]?.channel;
  check(`config reloaded after the restart: ${platform} channel`, got === opt.channel, `expected "${opt.channel}", found "${got}"`);
}

async function cmdDown() {
  const timeout = Number(opt.timeout ?? 30) * 1000;
  const gone = await until(async () => !(await httpUp()) && !(await wsUp(2500)), timeout, 500);
  check('Bridge no longer answers (Dashboard and WebSocket)', gone, gone ? '' : `still answering after ${timeout / 1000} s`);
}

/** Live probe (informational): lets the Bridge itself connect to a public Twitch chat (anonymous, read-only) and reports what happened. */
async function cmdProbeTwitch() {
  const channel = opt.channel && opt.channel !== 'true' ? opt.channel : 'twitch';
  const seconds = Number(opt.seconds ?? 30);
  const cfg = await api('/api/config', { platforms: { twitch: { channel, enabled: true } } });
  check('the Dashboard API accepts the Twitch channel', cfg.status === 200, `HTTP ${cfg.status}`);
  const feed = await openFeed();
  const t0 = Date.now();
  const started = await api('/api/start', { platforms: ['twitch'] });
  info(`start request: HTTP ${started.status}, started=${JSON.stringify(started.json?.started)} skipped=${JSON.stringify(started.json?.skipped)}`);
  /** @type {string[]} */
  const seen = [];
  let last = '';
  while (Date.now() - t0 < seconds * 1000) {
    const st = (await api('/api/state').catch(() => ({ json: null }))).json?.platforms?.twitch;
    const key = `${st?.state ?? '?'}${st?.code ? ` (${st.code})` : ''}${st?.detail ? ` - ${st.detail}` : ''}`;
    if (key !== last) {
      seen.push(key);
      info(`Twitch after ${Math.round((Date.now() - t0) / 1000)} s: ${key}`);
      last = key;
    }
    await sleep(1000);
  }
  const chat = feed.events.filter((e) => e.event === 'message').length;
  info(`Twitch chat messages received in ${seconds} s: ${chat}`);
  const stopped = await api('/api/stop', { platforms: ['twitch'] });
  info(`stop request: HTTP ${stopped.status}, stopped=${JSON.stringify(stopped.json?.stopped)}`);
  await sleep(1500);
  const after = (await api('/api/state')).json?.platforms?.twitch?.state;
  info(`Twitch state after the stop request: ${after}`);
  await api('/api/config', { platforms: { twitch: { enabled: false } } });
  feed.close();
  const connected = seen.some((x) => x.startsWith('connected'));
  info(`live probe result: ${connected ? 'Twitch reached the connected state from this device (DNS + TLS + WebSocket client work)' : `Twitch did NOT reach the connected state: ${seen.join(' -> ')}`}`);
}

/** @type {Record<string, () => Promise<unknown>>} */
const commands = { wait: cmdWait, check: cmdCheck, say: cmdSay, 'config-set': cmdConfigSet, 'config-expect': cmdConfigExpect, down: cmdDown, 'probe-twitch': cmdProbeTwitch };
if (!commands[cmd]) {
  console.error('usage: smoke_bridge.mjs wait|check|say|config-set|config-expect|down|probe-twitch [--host H] [--ws PORT] [--web PORT] [--token T]');
  process.exit(2);
}
try {
  await commands[cmd]();
} catch (e) {
  fail(cmd, e instanceof Error ? e.message : String(e));
}
process.exit(failed ? 1 : 0);
