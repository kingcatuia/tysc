import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import WebSocket from 'ws';
import { parseCliArgs } from '../src/cli.js';
import { main } from '../src/index.js';
import { TABLES, t } from '../src/i18n.js';
import { loadConfig, saveConfig, validateConfig, defaultConfig, applyPatch, normaliseChannel, channelProblem } from '../src/config.js';
import { Logger, safeLine } from '../src/log.js';
import { lanAddresses } from '../src/netinfo.js';
import { openBrowser, openCommand } from '../src/open.js';
import { waitFor } from './helpers.js';

test('CLI parsing', () => {
  assert.deepEqual(parseCliArgs([]), { ok: true, opts: { lan: false, demo: false, verbose: false, version: false, help: false } });
  const r = parseCliArgs(['--port', '20000', '--web-port=9000', '--lan', '--token', 'abcd1234', '--config', 'x.json', '--lang', 'en', '--no-autostart', '--demo', '--verbose']);
  assert.deepEqual(r.opts, { lan: true, demo: true, verbose: true, version: false, help: false, port: 20000, webPort: 9000, token: 'abcd1234', config: 'x.json', lang: 'en', autostart: false });
  assert.deepEqual(parseCliArgs(['--port']), { ok: false, key: 'cli.missing', args: ['--port'] });
  assert.deepEqual(parseCliArgs(['--port', '--lan']), { ok: false, key: 'cli.missing', args: ['--port'] });
  assert.equal(parseCliArgs(['--port', '70000']).key, 'cli.bad_value');
  assert.equal(parseCliArgs(['--lang', 'fr']).key, 'cli.bad_value');
  assert.equal(parseCliArgs(['--token', 'a b']).key, 'cli.bad_value');
  assert.deepEqual(parseCliArgs(['--nope']), { ok: false, key: 'cli.unknown', args: ['--nope'] });
  assert.equal(parseCliArgs(['-h']).opts.help, true);
  assert.equal(parseCliArgs(['--open']).opts.open, true);
  assert.equal('open' in parseCliArgs([]).opts, false);
});

test('--open: platform specific opener command, only ever for the local dashboard address', () => {
  assert.deepEqual(openCommand('http://127.0.0.1:8787/', 'win32', {}), { cmd: 'cmd', args: ['/c', 'start', '', 'http://127.0.0.1:8787/'] });
  assert.deepEqual(openCommand('http://127.0.0.1:8787/', 'darwin', {}), { cmd: 'open', args: ['http://127.0.0.1:8787/'] });
  assert.deepEqual(openCommand('http://127.0.0.1:8787/', 'linux', {}), { cmd: 'xdg-open', args: ['http://127.0.0.1:8787/'] });
  assert.equal(openCommand('http://127.0.0.1:8787/', 'linux', { TERMUX_VERSION: '0.118' }).cmd, 'termux-open-url');
  assert.equal(openCommand('http://127.0.0.1:8787/', 'linux', { PREFIX: '/data/data/com.termux/files/usr' }).cmd, 'termux-open-url');
  /** @type {any[]} */
  const calls = [];
  const fake = (/** @type {string} */ cmd, /** @type {string[]} */ args) => {
    calls.push([cmd, args]);
    return { on() {}, unref() {} };
  };
  assert.equal(openBrowser('http://127.0.0.1:8787/?token=abcd1234', { spawnFn: /** @type {any} */ (fake), platform: 'linux', env: {} }), true);
  assert.deepEqual(calls[0], ['xdg-open', ['http://127.0.0.1:8787/?token=abcd1234']]);
  assert.equal(openBrowser('https://evil.example/', { spawnFn: /** @type {any} */ (fake) }), false, 'never opens anything but the local dashboard');
  assert.equal(openBrowser('http://127.0.0.1:8787/ && calc', { spawnFn: /** @type {any} */ (fake) }), false);
  assert.equal(calls.length, 1);
  assert.equal(openBrowser('http://127.0.0.1:8787/', { spawnFn: /** @type {any} */ (() => { throw new Error('ENOENT'); }) }), false, 'a missing opener is not fatal');
});

test('i18n: both languages have exactly the same keys and placeholders', () => {
  const en = Object.keys(TABLES.en).sort();
  const vi = Object.keys(TABLES.vi).sort();
  assert.deepEqual(vi, en);
  for (const k of en) {
    const n = (s) => (s.match(/%s/g) ?? []).length;
    assert.equal(n(TABLES.vi[k]), n(TABLES.en[k]), k);
  }
  assert.equal(TABLES.en['credits.original'], 'Original Mod Author: ijustseen');
  assert.equal(TABLES.en['credits.port'], 'Bedrock Port Developer: King Cat Uia');
  assert.equal(TABLES.vi['credits.original'], 'Tác giả bản gốc: ijustseen');
  assert.equal(TABLES.vi['credits.port'], 'Người thực hiện bản port Bedrock: King Cat Uia');
  assert.equal(t('en', 'start.dashboard', 'X'), 'Dashboard: X');
  assert.equal(t('vi', 'missing.key'), 'missing.key');
});

test('config: defaults never join anyone, validation clamps, channels are normalised', () => {
  const d = defaultConfig();
  for (const p of Object.values(d.platforms)) assert.equal(p.channel, '');
  assert.equal(d.platforms.tiktok.gifts, false);
  assert.equal(d.platforms.tiktok.follows, false);
  assert.equal(d.autostart, false);
  const v = validateConfig({ minecraft: { port: 99999, maxChars: 1, maxPerSecond: 'x', host: 'bad host!' }, web: { token: 'a b!c' }, lang: 'xx' });
  assert.equal(v.minecraft.port, 65535);
  assert.equal(v.minecraft.maxChars, 20);
  assert.equal(v.minecraft.maxPerSecond, 6);
  assert.equal(v.minecraft.host, '0.0.0.0');
  assert.equal(v.web.token, 'abc');
  assert.equal(v.lang, 'vi');
  assert.equal(normaliseChannel('twitch', 'https://www.twitch.tv/SomeOne?x=1'), 'someone');
  assert.equal(normaliseChannel('twitch', '#Chan'), 'chan');
  assert.equal(normaliseChannel('kick', 'kick.com/Some_Name'), 'some-name');
  assert.equal(normaliseChannel('tiktok', 'https://www.tiktok.com/@user.name/live'), 'user.name');
  assert.equal(normaliseChannel('youtube', ' @Handle '), '@Handle');
  assert.equal(channelProblem('twitch', 'a b'), 'invalid');
  assert.equal(channelProblem('twitch', ''), 'empty');
  assert.equal(channelProblem('youtube', '@anything goes'), null);
  assert.equal(applyPatch(d, { platforms: { twitch: { channel: 'Abc' }, bogus: { x: 1 } }, minecraft: { maxChars: 500 } }).minecraft.maxChars, 300);
});

test('config file: missing -> defaults, broken -> backup, save is atomic and private', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tysc-'));
  try {
    const file = join(dir, 'cfg.json');
    assert.equal(loadConfig(file).exists, false);
    assert.deepEqual(saveConfig(file, validateConfig({ platforms: { twitch: { channel: 'abc' } } })), { ok: true });
    assert.equal(loadConfig(file).config.platforms.twitch.channel, 'abc');
    assert.equal(existsSync(file + '.tmp'), false);
    writeFileSync(file, '{ not json');
    const l = loadConfig(file);
    assert.ok(l.error);
    assert.equal(l.config.platforms.twitch.channel, '');
    assert.equal(readFileSync(file + '.bad', 'utf8'), '{ not json');
    writeFileSync(file, '﻿' + JSON.stringify({ lang: 'en' }));
    assert.equal(loadConfig(file).config.lang, 'en', 'a BOM is tolerated');
    assert.equal(saveConfig(join(dir, 'x', 'y', 'z.json'), defaultConfig()).ok, true, 'creates folders');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('logger: levels, ring buffer, control characters removed', () => {
  const lines = [];
  const log = new Logger({ level: 'info', ring: 3, sink: (l) => lines.push(l) });
  log.debug('x', 'hidden');
  for (let i = 0; i < 5; i++) log.info('x', 'line' + i);
  assert.equal(log.entries().length, 3);
  assert.equal(lines.length, 5);
  assert.equal(safeLine('a\u001b[31mred\u0007\nb'), 'a [31mred  b');
  log.warn('scope', 'esc' + String.fromCharCode(27) + '[2J');
  assert.ok(!lines.at(-1).includes(String.fromCharCode(27)));
});

test('lanAddresses prefers private ranges and survives a failing source', () => {
  const fake = () => ({
    lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    a: [{ family: 'IPv4', address: '8.8.4.4', internal: false }, { family: 'IPv6', address: 'fe80::1', internal: false }],
    b: [{ family: 'IPv4', address: '192.168.1.20', internal: false }, { family: 'IPv4', address: '169.254.1.1', internal: false }],
    c: [{ family: 4, address: '10.0.0.7', internal: false }],
  });
  assert.deepEqual(lanAddresses(fake), ['192.168.1.20', '10.0.0.7', '8.8.4.4']);
  assert.deepEqual(lanAddresses(() => { throw new Error('denied'); }), []);
});

test('main(): starts on ephemeral ports, creates the config, relays a test message to a fake Bedrock client, stops cleanly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tysc-main-'));
  const lines = [];
  let app;
  try {
    /** @type {string[]} */
    const opened = [];
    app = await main(['--port', '0', '--web-port', '0', '--no-autostart', '--open', '--lang', 'en'], { out: (l) => lines.push(l), cwd: dir, installSignals: false, sink: null, opener: (u) => opened.push(u) });
    assert.ok(app, lines.join('\n'));
    assert.ok(lines.some((l) => l.startsWith('Take Your Stream Chat Bridge ')));
    assert.ok(lines.includes('Original Mod Author: ijustseen'));
    assert.ok(lines.includes('Bedrock Port Developer: King Cat Uia'));
    assert.ok(lines.some((l) => l.includes('/connect ws://127.0.0.1:')));
    assert.ok(existsSync(join(dir, 'tysc-bridge.config.json')), 'default config written on first start');
    assert.deepEqual(opened, [`http://127.0.0.1:${app.web.port}/`], '--open hands the dashboard address to the opener');

    const commands = [];
    const ws = new WebSocket(`ws://127.0.0.1:${app.mc.port}`);
    ws.on('message', (d) => {
      const f = JSON.parse(String(d));
      if (f.header.messagePurpose === 'commandRequest') {
        commands.push(f.body.commandLine);
        ws.send(JSON.stringify({ header: { requestId: f.header.requestId, messagePurpose: 'commandResponse', version: 1 }, body: { statusCode: 0 } }));
      }
    });
    await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
    await waitFor(() => commands.some((c) => c.startsWith('scriptevent tysc:hello')), 3000, 'hello');

    const res = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: app.web.port, path: '/api/test', method: 'POST', headers: { 'content-type': 'application/json', 'x-tysc': '1' } }, resolve);
      req.on('error', reject);
      req.end('{"text":"end to end"}');
    });
    assert.equal(res.statusCode, 200);
    res.resume();
    await waitFor(() => commands.some((c) => c.startsWith('scriptevent tysc:msg ') && c.includes('end to end')), 3000, 'message in the game');
    ws.terminate();
    await app.stop();
    app = null;
  } finally {
    if (app) await app.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('main(): --version, --help and bad options need no network', async () => {
  const lines = [];
  assert.equal(await main(['--version'], { out: (l) => lines.push(l), installSignals: false }), null);
  assert.match(lines[0], /^\d+\.\d+\.\d+$/);
  lines.length = 0;
  assert.equal(await main(['--help', '--lang', 'en'], { out: (l) => lines.push(l), installSignals: false, cwd: tmpdir() }), null);
  assert.ok(lines[0].startsWith('Usage: node src/index.js'));
  lines.length = 0;
  process.exitCode = 0;
  assert.equal(await main(['--bogus'], { out: (l) => lines.push(l), installSignals: false, env: { LANG: 'en_US.UTF-8' } }), null);
  assert.equal(process.exitCode, 2);
  process.exitCode = 0;
  assert.ok(lines[0].includes('--bogus'));
});
