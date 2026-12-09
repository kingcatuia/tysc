import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Hub } from '../src/hub.js';
import { defaultConfig, validateConfig } from '../src/config.js';
import { collect, expectNoLeaks, handles } from './helpers.js';

class FakeClient extends EventEmitter {
  constructor(name, options) {
    super();
    this.name = name;
    this.options = options;
    this.started = 0;
    this.stopped = 0;
  }
  async start() {
    this.started++;
    this.emit('status', { state: 'connecting', code: '', detail: '', label: this.options.channel });
    this.emit('status', { state: 'connected', code: '', detail: '', label: this.options.channel });
  }
  stop() {
    this.stopped++;
    this.emit('status', { state: 'idle', code: '', detail: '', label: '' });
  }
}

function makeHub(patch = {}, extra = {}) {
  /** @type {FakeClient[]} */
  const created = [];
  const saved = [];
  const config = validateConfig({
    platforms: {
      twitch: { enabled: true, channel: 'mychannel' },
      youtube: { enabled: true, channel: '@mychannel' },
      kick: { enabled: false, channel: '' },
      tiktok: { enabled: true, channel: 'tiktoker', gifts: false, follows: false },
    },
    ...patch,
  });
  const hub = new Hub({
    config,
    createClient: async (name, options) => {
      const c = new FakeClient(name, options);
      created.push(c);
      return c;
    },
    onConfigChange: (c) => saved.push(c),
    ...extra,
  });
  return { hub, created, saved, messages: collect(hub, 'message'), statuses: collect(hub, 'status') };
}

const chat = (over = {}) => ({ kind: 'chat', id: 'm1', login: 'viewer1', name: 'Viewer1', text: 'hello world', roles: { moderator: true }, emotes: [], ...over });

test('initial states follow the configuration', () => {
  const { hub } = makeHub();
  const snap = hub.snapshot().platforms;
  assert.equal(snap.twitch.state, 'idle');
  assert.equal(snap.kick.state, 'disabled');
  assert.deepEqual(hub.helloPlatforms().twitch, { state: 'idle', enabled: true, channel: 'mychannel' });
  hub.shutdown();
});

test('start / stop lifecycle, statuses and unknown / disabled platforms', async () => {
  const { hub, created, statuses } = makeHub();
  const r = await hub.start(null);
  assert.deepEqual(r.started.sort(), ['tiktok', 'twitch', 'youtube']);
  assert.equal(created.length, 3);
  assert.equal(hub.status.twitch.state, 'connected');
  assert.ok(statuses.some((s) => s.platform === 'twitch' && s.state === 'connected'));
  assert.equal(created.find((c) => c.name === 'twitch').options.channel, 'mychannel');
  // starting again does not create a second client
  await hub.start(['twitch']);
  assert.equal(created.length, 3);
  // explicit start of a disabled platform is reported
  const k = await hub.start(['kick']);
  assert.deepEqual(k.skipped, [{ name: 'kick', reason: 'disabled' }]);
  const stopped = hub.stop(['twitch']);
  assert.deepEqual(stopped, ['twitch']);
  assert.equal(created.find((c) => c.name === 'twitch').stopped, 1);
  assert.equal(hub.status.twitch.state, 'idle');
  hub.shutdown();
  assert.ok(created.every((c) => c.stopped >= 1));
});

test('missing or invalid channel gives a bad_config status and no connector', async () => {
  const { hub, created } = makeHub({ platforms: { twitch: { enabled: true, channel: '' }, youtube: { enabled: true, channel: 'x' }, tiktok: { enabled: true, channel: 'a b!' } } });
  const r = await hub.start(['twitch', 'tiktok']);
  assert.equal(r.started.length, 0);
  assert.equal(created.length, 0);
  assert.equal(hub.status.twitch.code, 'bad_config');
  assert.equal(hub.status.tiktok.code, 'bad_config');
  hub.shutdown();
});

test('messages: payload equals the golden wire format, view carries emote URLs, duplicates dropped', async () => {
  const { hub, created, messages } = makeHub();
  await hub.start(['twitch']);
  const c = created[0];
  c.emit('message', chat({ color: 0xff4500, roles: { subscriber: true, moderator: true }, ts: 1733300000000, text: 'hi Kappa', emotes: [{ start: 3, end: 7 }], emoteUrls: { Kappa: 'https://img/k.png' } }));
  c.emit('message', chat({ text: 'same id again' }));
  assert.equal(messages.length, 1);
  assert.equal(
    messages[0].payload,
    '{"v":1,"k":"c","p":"tw","i":"m1","u":"viewer1","n":"Viewer1","m":"hi Kappa","c":"FF4500","r":"sm","e":[[3,7]],"t":1733300000000}',
  );
  assert.deepEqual(messages[0].view.emotes, [{ start: 3, end: 7, name: 'Kappa', url: 'https://img/k.png' }]);
  assert.equal(messages[0].view.color, '#FF4500');
  assert.equal(hub.stats.twitch.duplicates, 1);
  assert.equal(hub.stats.twitch.forwarded, 1);
  c.emit('message', chat({ id: 'm2', text: '   ' }));
  assert.equal(hub.stats.twitch.blank, 1);
  hub.shutdown();
});

test('dedupe window is bounded', async () => {
  const { hub, created } = makeHub({}, { rateCapacity: 1e9, ratePerSecond: 1e9 });
  await hub.start(['twitch']);
  for (let i = 0; i < 2100; i++) created[0].emit('message', chat({ id: 'id' + i }));
  assert.ok(hub.seen.twitch.size <= 2000);
  const before = hub.stats.twitch.forwarded;
  created[0].emit('message', chat({ id: 'id0' })); // fell out of the window: accepted again
  assert.equal(hub.stats.twitch.forwarded, before + 1);
  hub.shutdown();
});

test('per-platform rate limit drops chat but never gifts', async () => {
  let now = 1000;
  const { hub, created, messages } = makeHub({ platforms: { tiktok: { enabled: true, channel: 'tiktoker', gifts: true, follows: true } } }, { now: () => now, rateCapacity: 5, ratePerSecond: 5 });
  await hub.start(['tiktok']);
  const c = created[0];
  for (let i = 0; i < 20; i++) c.emit('message', chat({ id: 'c' + i, text: 'm' + i }));
  assert.equal(messages.length, 5);
  assert.equal(hub.stats.tiktok.rateLimited, 15);
  c.emit('message', { kind: 'gift', id: 'g1', login: 'fan', name: 'Fan', text: 'Rose', count: 3 });
  assert.equal(messages.length, 6);
  now += 1000; // tokens refill
  c.emit('message', chat({ id: 'after' }));
  assert.equal(messages.length, 7);
  hub.shutdown();
});

test('gifts and follows are gated by the platform options (default OFF)', async () => {
  const { hub, created, messages } = makeHub();
  await hub.start(['tiktok']);
  const c = created[0];
  c.emit('message', { kind: 'gift', id: 'g1', login: 'fan', name: 'Fan', text: 'Rose', count: 2 });
  c.emit('message', { kind: 'follow', id: 'f1', login: 'fan', name: 'Fan' });
  assert.equal(messages.length, 0);
  assert.equal(hub.stats.tiktok.gated, 2);
  hub.updatePlatform('tiktok', { gifts: true });
  c.emit('message', { kind: 'gift', id: 'g2', login: 'fan', name: 'Fan', text: 'Rose', count: 2 });
  c.emit('message', { kind: 'follow', id: 'f2', login: 'fan', name: 'Fan' });
  assert.equal(messages.length, 1);
  assert.equal(JSON.parse(messages[0].payload).k, 'g');
  assert.equal(messages[0].view.kind, 'gift');
  hub.shutdown();
});

test('configuration changes: channel change restarts, disabling stops, every change is saved', async () => {
  const { hub, created, saved } = makeHub();
  await hub.start(['twitch']);
  assert.equal(created.length, 1);
  hub.updatePlatform('twitch', { channel: 'https://www.twitch.tv/Other_Chan' });
  assert.equal(created[0].stopped, 1);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(created.length, 2);
  assert.equal(created[1].options.channel, 'other_chan');
  assert.equal(saved.at(-1).platforms.twitch.channel, 'other_chan');
  hub.updatePlatform('twitch', { enabled: false });
  assert.equal(created[1].stopped, 1);
  assert.equal(hub.status.twitch.state, 'disabled');
  const r = hub.applyConfigPatch({ minecraft: { port: 20000 }, lang: 'en' });
  assert.equal(r.restartRequired, true);
  assert.equal(hub.config.lang, 'en');
  hub.shutdown();
});

test('control actions', async () => {
  const { hub, created, messages } = makeHub();
  assert.deepEqual(await hub.applyControl({ q: 1, a: 'hello' }), { ok: true, args: ['hello'], resend: true });
  const s = await hub.applyControl({ q: 2, a: 'start', platforms: ['twitch', 'youtube'] });
  assert.deepEqual(s, { ok: true, args: ['start', 'tw', 'yt'] });
  assert.equal(created.length, 2);
  const set = await hub.applyControl({ q: 3, a: 'set', platform: 'kick', enabled: true, channel: 'Streamer_X' });
  assert.deepEqual(set, { ok: true, args: ['set', 'kk'] });
  assert.equal(hub.config.platforms.kick.channel, 'streamer-x');
  assert.equal(hub.config.platforms.kick.enabled, true);
  const t = await hub.applyControl({ q: 4, a: 'test', text: 'Xin chào' });
  assert.equal(t.ok, true);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].view.test, true);
  assert.equal(JSON.parse(messages[0].payload).m, 'Xin chào');
  const st = await hub.applyControl({ q: 5, a: 'stop', platforms: null });
  assert.deepEqual(st.args.slice(0, 1), ['stop']);
  assert.equal(created.every((c) => c.stopped === 1), true);
  const none = await hub.applyControl({ q: 6, a: 'start', platforms: ['tiktok'] });
  assert.equal(none.ok, true);
  hub.shutdown();
});

test('a stale client (replaced or stopped) cannot inject messages or statuses', async () => {
  const { hub, created, messages } = makeHub();
  await hub.start(['twitch']);
  const old = created[0];
  hub.stop(['twitch']);
  old.emit('message', chat());
  old.emit('status', { state: 'connected', code: '', detail: '', label: 'x' });
  assert.equal(messages.length, 0);
  assert.equal(hub.status.twitch.state, 'idle');
  hub.shutdown();
});

test('shutdown leaves no handles behind', async () => {
  const before = handles();
  const { hub } = makeHub();
  await hub.start(null);
  hub.shutdown();
  await expectNoLeaks(before, assert);
  assert.equal(defaultConfig().platforms.twitch.channel, '');
});
