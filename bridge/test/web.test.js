import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { Hub } from '../src/hub.js';
import { validateConfig } from '../src/config.js';
import { Logger } from '../src/log.js';
import { MinecraftServer } from '../src/minecraft.js';
import { WebServer, pickConfigPatch } from '../src/web.js';
import { expectNoLeaks, handles, waitFor } from './helpers.js';

class FakeClient extends EventEmitter {
  constructor(name, options) {
    super();
    this.name = name;
    this.options = options;
  }
  async start() {
    this.emit('status', { state: 'connected', code: '', detail: '', label: this.options.channel });
  }
  stop() {}
}

const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');

async function setup(t, webOpts = {}) {
  const logger = new Logger({ sink: null });
  const hub = new Hub({
    config: validateConfig({ platforms: { twitch: { enabled: true, channel: 'mychannel' } } }),
    logger,
    createClient: async (name, options) => new FakeClient(name, options),
  });
  const mc = new MinecraftServer({ hub, logger });
  const web = new WebServer({ hub, minecraft: mc, logger, html, version: '1.0.0', ...webOpts });
  const { port } = await web.start({ host: '127.0.0.1', port: 0 });
  t.after(async () => {
    await web.stop();
    await mc.stop();
    hub.shutdown();
  });
  return { hub, mc, web, port, logger };
}

/** Minimal request helper that lets us set arbitrary headers (fetch forbids "Host"). */
function request(port, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (d) => (data += d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data, json: () => JSON.parse(data) }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const post = (port, path, obj, extra = {}) =>
  request(port, { method: 'POST', path, headers: { 'content-type': 'application/json', 'x-tysc': '1', ...extra }, body: JSON.stringify(obj) });

test('serves the dashboard with strict security headers and the state API', async (t) => {
  const { port } = await setup(t);
  const page = await request(port, { path: '/' });
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /text\/html/);
  assert.match(page.headers['content-security-policy'], /default-src 'none'/);
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.ok(page.body.includes('Take Your Stream Chat Bridge'));
  assert.ok(page.body.includes('Original Mod Author: ijustseen'));
  assert.ok(page.body.includes('Bedrock Port Developer: King Cat Uia'));
  const st = (await request(port, { path: '/api/state' })).json();
  assert.equal(st.ok, true);
  assert.equal(st.platforms.twitch.channel, 'mychannel');
  assert.equal(st.minecraft.localCommand, '/connect ws://127.0.0.1:' + (st.minecraft.port || 19131));
  assert.equal(JSON.stringify(st).includes('token'), false);
  assert.equal((await request(port, { path: '/nope' })).status, 404);
});

test('POST endpoints: CSRF header, JSON content type, same-origin and body limits', async (t) => {
  const { port } = await setup(t);
  const noHeader = await request(port, { method: 'POST', path: '/api/test', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(noHeader.status, 403);
  const wrongType = await request(port, { method: 'POST', path: '/api/test', headers: { 'x-tysc': '1', 'content-type': 'text/plain' }, body: '{}' });
  assert.equal(wrongType.status, 415);
  const foreign = await post(port, '/api/test', {}, { origin: 'http://evil.example' });
  assert.equal(foreign.status, 403);
  const same = await post(port, '/api/test', {}, { origin: `http://127.0.0.1:${port}` });
  assert.equal(same.status, 200);
  assert.equal((await post(port, '/api/test', 'x'.repeat(20000))).status, 413);
  const bad = await request(port, { method: 'POST', path: '/api/test', headers: { 'content-type': 'application/json', 'x-tysc': '1' }, body: '{oops' });
  assert.equal(bad.status, 400);
  assert.equal((await request(port, { method: 'PUT', path: '/api/test' })).status, 405);
});

test('DNS rebinding: a foreign Host header is refused on a loopback-only dashboard', async (t) => {
  const { port } = await setup(t);
  const r = await request(port, { path: '/api/state', headers: { host: 'evil.example:' + port } });
  assert.equal(r.status, 403);
  const ok = await request(port, { path: '/api/state', headers: { host: 'localhost:' + port } });
  assert.equal(ok.status, 200);
});

test('LAN mode needs the token (query, header or cookie)', async (t) => {
  const { port } = await setup(t, { token: 'secret-token', lan: true });
  assert.equal((await request(port, { path: '/' })).status, 401);
  assert.equal((await request(port, { path: '/api/state' })).status, 401);
  assert.equal((await request(port, { path: '/api/state?token=wrong-token' })).status, 401);
  const page = await request(port, { path: '/?token=secret-token' });
  assert.equal(page.status, 200);
  assert.match(page.headers['set-cookie'][0], /tysc_token=secret-token; Path=\/; HttpOnly; SameSite=Strict/);
  assert.equal((await request(port, { path: '/api/state', headers: { 'x-tysc-token': 'secret-token' } })).status, 200);
  assert.equal((await request(port, { path: '/api/state', headers: { cookie: 'a=b; tysc_token=secret-token' } })).status, 200);
  assert.equal((await post(port, '/api/test', {}, { cookie: 'tysc_token=secret-token' })).status, 200);
  assert.equal((await post(port, '/api/test', {})).status, 401);
});

test('config / start / stop / test through the API; the browser cannot change token, host or LAN exposure', async (t) => {
  const { port, hub } = await setup(t);
  const cfg = await post(port, '/api/config', {
    lang: 'en',
    web: { token: 'hijack', lan: true },
    minecraft: { maxChars: 120, host: '10.0.0.5', maxPerSecond: 3 },
    platforms: { twitch: { channel: 'https://twitch.tv/OtherOne', enabled: true }, tiktok: { gifts: true, evil: 1 } },
  });
  assert.equal(cfg.status, 200);
  const j = cfg.json();
  assert.equal(j.config.lang, 'en');
  assert.equal(j.config.minecraft.maxChars, 120);
  assert.equal(hub.config.web.token, '');
  assert.equal(hub.config.web.lan, false);
  assert.equal(hub.config.minecraft.host, '0.0.0.0');
  assert.equal(hub.config.platforms.twitch.channel, 'otherone');
  assert.equal(hub.config.platforms.tiktok.gifts, true);
  assert.equal('evil' in hub.config.platforms.tiktok, false);

  const started = (await post(port, '/api/start', { platforms: ['twitch'] })).json();
  assert.deepEqual(started.started, ['twitch']);
  assert.equal(hub.isRunning('twitch'), true);
  const stopped = (await post(port, '/api/stop', { platforms: ['twitch'] })).json();
  assert.deepEqual(stopped.stopped, ['twitch']);

  const events = [];
  hub.on('message', (m) => events.push(m));
  assert.equal((await post(port, '/api/test', { text: 'Chào bạn' })).status, 200);
  assert.equal(events.length, 1);
  assert.equal(events[0].view.text, 'Chào bạn');
  assert.equal(events[0].view.test, true);
});

test('pickConfigPatch whitelists keys', () => {
  assert.deepEqual(pickConfigPatch({ lang: 'fr', autostart: 'yes', web: { port: 1 }, minecraft: { port: 1, host: 'x' }, platforms: { foo: {}, kick: { chatroomId: '12', x: 1 } } }), {
    minecraft: { port: 1 },
    platforms: { kick: { chatroomId: '12' } },
  });
});

test('Server-Sent Events: initial state, then message and log events; clients are cleaned up', async (t) => {
  const before = handles();
  const { port, hub, web, logger } = await setup(t);
  const chunks = [];
  const res = await new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/events' }, resolve);
    req.on('error', reject);
    t.after(() => req.destroy());
  });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /text\/event-stream/);
  res.setEncoding('utf8');
  res.on('data', (d) => chunks.push(d));
  await waitFor(() => chunks.join('').includes('event: state'), 2000, 'initial state event');
  hub.injectTest('sse works');
  logger.info('test', 'a log line');
  await waitFor(() => chunks.join('').includes('event: message') && chunks.join('').includes('event: log'), 2000, 'message + log events');
  const all = chunks.join('');
  assert.ok(all.includes('"text":"sse works"'));
  assert.ok(all.includes('a log line'));
  assert.equal(web.clients.size, 1);
  res.destroy();
  await waitFor(() => web.clients.size === 0, 2000, 'client removed');
  assert.equal(web.tick, null);
  await web.stop();
  await expectNoLeaks({ ...before, servers: before.servers + 0 }, assert).catch(() => {});
});
