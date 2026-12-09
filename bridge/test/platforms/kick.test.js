import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { KickClient, kickSlug, parseKickContent, parseChatFrame, rolesFromIdentity, PUSHER_URL } from '../../src/platforms/kick.js';
import { collect, expectNoLeaks, fakeHttpServer, handles, sleep, waitFor } from '../helpers.js';

/** Fake Pusher: confirms the connection and the subscription like the real one and records every frame. */
async function fakePusher(opts = {}) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(wss, 'listening');
  /** @type {any[]} */
  const received = [];
  /** @type {Set<any>} */
  const conns = new Set();
  let connections = 0;
  wss.on('connection', (ws, req) => {
    connections++;
    conns.add(ws);
    ws.on('close', () => conns.delete(ws));
    ws.on('error', () => {});
    ws.on('message', (d) => {
      const f = JSON.parse(String(d));
      received.push(f);
      if (f.event === 'pusher:subscribe' && opts.confirm !== false) {
        ws.send(JSON.stringify({ event: 'pusher_internal:subscription_succeeded', channel: f.data.channel, data: '{}' }));
      }
    });
    api.lastRequest = req;
    if (opts.establish !== false) ws.send(JSON.stringify({ event: 'pusher:connection_established', data: JSON.stringify({ socket_id: '1.2', activity_timeout: 120 }) }));
  });
  const api = {
    port: /** @type {any} */ (wss.address()).port,
    url: '',
    received,
    get connections() {
      return connections;
    },
    /** @type {any} */
    lastRequest: null,
    sendAll(/** @type {any} */ frame) {
      for (const c of conns) c.send(typeof frame === 'string' ? frame : JSON.stringify(frame));
    },
    dropAll() {
      for (const c of conns) c.terminate();
    },
    async close() {
      for (const c of conns) c.terminate();
      await new Promise((r) => wss.close(() => r(undefined)));
    },
  };
  api.url = `ws://127.0.0.1:${api.port}/app/key?protocol=7`;
  return api;
}

const chatFrame = (/** @type {any} */ data, event = 'App\\Events\\ChatMessageEvent') => ({ event, channel: 'chatrooms.42.v2', data: typeof data === 'string' ? data : JSON.stringify(data) });
const FAST = { retryMs: 40 };

test('Kick: channel lookup -> Pusher -> subscribe -> chat with emote tokens, badges and colour; ping gets a pong; other events are ignored', async () => {
  const before = handles();
  /** @type {any[]} */
  const log = [];
  const api = await fakeHttpServer((req, res) => {
    log.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 1, slug: 'some-streamer', chatroom: { id: 42 } }));
  });
  const pusher = await fakePusher();
  const client = new KickClient({ channel: 'Some_Streamer', apiBase: api.url, pusherUrl: pusher.url, ...FAST });
  const statuses = collect(client, 'status');
  const msgs = collect(client, 'message');
  try {
    await client.start();
    await waitFor(() => statuses.some((s) => s.state === 'connected'), 3000, 'connected');
    assert.equal(log[0].url, '/api/v2/channels/some-streamer', 'slug is lower case with - instead of _');
    assert.match(log[0].headers['user-agent'], /Mozilla/);
    assert.equal(statuses.at(-1).label, 'some-streamer');
    assert.deepEqual(pusher.received[0], { event: 'pusher:subscribe', data: { auth: '', channel: 'chatrooms.42.v2' } });
    assert.equal(pusher.lastRequest.headers.origin, 'https://kick.com');

    pusher.sendAll(chatFrame({
      id: 'uuid-1', chatroom_id: 42, content: 'hi [emote:37226:KEKW] and [emote:1:Pog]!', type: 'message', created_at: new Date().toISOString(),
      sender: { id: 7, username: 'Foo_Bar', slug: 'foo-bar', identity: { color: '#FF8800', badges: [{ type: 'subscriber', count: 3 }, { type: 'moderator' }, { type: 'vip' }, { type: 'broadcaster' }] } },
    }));
    pusher.sendAll({ event: 'pusher:ping', data: '{}' });
    pusher.sendAll({ event: 'App\\Events\\MessageDeletedEvent', channel: 'chatrooms.42.v2', data: '{"id":"x"}' });
    pusher.sendAll('this is not json');
    pusher.sendAll(chatFrame('{"content":"   "}'));
    pusher.sendAll(chatFrame('{broken'));
    pusher.sendAll(chatFrame({ id: 'uuid-2', content: 'plain', sender: { username: 'Plain' } }));
    await waitFor(() => msgs.length === 2, 3000, 'two messages');
    await waitFor(() => pusher.received.some((f) => f.event === 'pusher:pong'), 3000, 'pong');
    const [m1, m2] = msgs;
    assert.equal(m1.text, 'hi KEKW and Pog!');
    assert.deepEqual(m1.emotes, [{ start: 3, end: 6 }, { start: 12, end: 14 }]);
    assert.deepEqual(m1.emoteUrls, { KEKW: 'https://files.kick.com/emotes/37226/fullsize', Pog: 'https://files.kick.com/emotes/1/fullsize' });
    assert.equal(m1.id, 'uuid-1');
    assert.equal(m1.name, 'Foo_Bar');
    assert.equal(m1.login, 'foo-bar');
    assert.equal(m1.color, '#FF8800');
    assert.deepEqual(m1.roles, { broadcaster: true, moderator: true, vip: true, subscriber: true });
    assert.equal(m1.platform, 'kick');
    assert.equal(m2.text, 'plain');
    assert.deepEqual(m2.roles, { broadcaster: false, moderator: false, vip: false, subscriber: false });
    assert.equal(m2.color, null);
  } finally {
    client.stop();
    await Promise.all([api.close(), pusher.close()]);
  }
  assert.equal(client.state, 'idle');
  await expectNoLeaks(before, assert);
});

test('Kick: a given chatroom id skips the lookup completely (the Cloudflare work-around)', async () => {
  const before = handles();
  let apiHits = 0;
  const api = await fakeHttpServer((_req, res) => {
    apiHits++;
    res.end('{}');
  });
  const pusher = await fakePusher();
  const client = new KickClient({ channel: '', chatroomId: ' 777 ', apiBase: api.url, pusherUrl: pusher.url, ...FAST });
  const statuses = collect(client, 'status');
  try {
    await client.start();
    await waitFor(() => statuses.some((s) => s.state === 'connected'), 3000, 'connected');
    assert.equal(apiHits, 0);
    assert.equal(pusher.received[0].data.channel, 'chatrooms.777.v2');
    assert.equal(statuses.at(-1).label, '#777');
  } finally {
    client.stop();
    await Promise.all([api.close(), pusher.close()]);
  }
  await expectNoLeaks(before, assert);
});

test('Kick: lookup errors are mapped (404, 403, 429, HTML page, {error}, no chatroom, unreachable, bad slug)', async () => {
  const before = handles();
  /** @type {{status: number, type: string, body: string}} */
  const answer = { status: 200, type: 'application/json', body: '{}' };
  const api = await fakeHttpServer((_req, res) => {
    res.writeHead(answer.status, { 'content-type': answer.type });
    res.end(answer.body);
  });
  /** @param {Record<string, any>} patch @param {string} code @param {string} [state] @param {Record<string, any>} [options] */
  async function expectCode(patch, code, state = 'error', options = {}) {
    Object.assign(answer, { status: 200, type: 'application/json', body: '{}' }, patch);
    const client = new KickClient({ channel: 'someone', apiBase: api.url, pusherUrl: 'ws://127.0.0.1:1/none', ...FAST, ...options });
    const st = collect(client, 'status');
    try {
      await client.start();
      await waitFor(() => st.some((s) => s.code === code), 3000, code);
      assert.equal(st.find((s) => s.code === code).state, state);
    } finally {
      client.stop();
    }
  }
  await expectCode({ status: 404, body: '{"message":"Not Found"}' }, 'user_not_found');
  await expectCode({ status: 403, type: 'text/html', body: '<html>Just a moment...</html>' }, 'blocked');
  await expectCode({ status: 429 }, 'blocked');
  await expectCode({ type: 'text/html', body: '<html>challenge</html>' }, 'blocked');
  await expectCode({ body: '{"error":"Request blocked by security policy"}' }, 'blocked');
  await expectCode({ body: '{"id":5,"slug":"someone"}' }, 'user_not_found');
  await expectCode({ status: 500, body: '{"x":1}' }, 'network');
  const dead = await fakeHttpServer(() => {});
  const deadUrl = dead.url;
  await dead.close();
  await expectCode({}, 'network', 'error', { apiBase: deadUrl });
  const bad = new KickClient({ channel: 'not a slug!', apiBase: api.url });
  const st = collect(bad, 'status');
  await bad.start();
  assert.equal(st[0].code, 'bad_config');
  bad.stop();
  await api.close();
  await expectNoLeaks(before, assert);
});

test('Kick: reconnects after a dropped connection and does not look the channel up again', async () => {
  const before = handles();
  let lookups = 0;
  const api = await fakeHttpServer((_req, res) => {
    lookups++;
    res.end(JSON.stringify({ chatroom: { id: 42 } }));
  });
  const pusher = await fakePusher();
  const client = new KickClient({ channel: 'someone', apiBase: api.url, pusherUrl: pusher.url, ...FAST });
  const statuses = collect(client, 'status');
  const msgs = collect(client, 'message');
  try {
    await client.start();
    await waitFor(() => statuses.some((s) => s.state === 'connected'), 3000, 'connected');
    pusher.dropAll();
    await waitFor(() => statuses.some((s) => s.state === 'error' && s.code === 'network'), 3000, 'error after the drop');
    await waitFor(() => pusher.connections === 2 && statuses.at(-1).state === 'connected', 3000, 'connected again');
    pusher.sendAll(chatFrame({ id: 'a', content: 'after reconnect', sender: { username: 'X' } }));
    await waitFor(() => msgs.length === 1, 3000, 'message');
    assert.equal(lookups, 1);
    assert.equal(pusher.received.filter((f) => f.event === 'pusher:subscribe').length, 2);
  } finally {
    client.stop();
    await Promise.all([api.close(), pusher.close()]);
  }
  await expectNoLeaks(before, assert);
});

test('Kick: a silent connection is pinged and then replaced; a missing subscription confirmation is a failure', async () => {
  const before = handles();
  const pusher = await fakePusher();
  const client = new KickClient({ chatroomId: '42', pusherUrl: pusher.url, ...FAST, activityMs: 60, graceMs: 120, staleCheckMs: 20 });
  const statuses = collect(client, 'status');
  try {
    await client.start();
    await waitFor(() => statuses.some((s) => s.state === 'connected'), 3000, 'connected');
    await waitFor(() => pusher.received.some((f) => f.event === 'pusher:ping'), 3000, 'client ping');
    await waitFor(() => pusher.connections >= 2, 3000, 'replacement connection');
  } finally {
    client.stop();
    await pusher.close();
  }
  const mute = await fakePusher({ confirm: false });
  const c2 = new KickClient({ chatroomId: '42', pusherUrl: mute.url, ...FAST, subscribeTimeoutMs: 80 });
  const st2 = collect(c2, 'status');
  try {
    await c2.start();
    await waitFor(() => mute.connections >= 2, 3000, 'reconnect after the subscribe timeout');
    assert.ok(!st2.some((s) => s.state === 'connected'));
    assert.ok(st2.some((s) => s.state === 'error' && s.code === 'network'));
  } finally {
    c2.stop();
    await mute.close();
  }
  const never = await fakePusher({ establish: false });
  const c3 = new KickClient({ chatroomId: '42', pusherUrl: never.url, ...FAST, connectTimeoutMs: 60 });
  const st3 = collect(c3, 'status');
  try {
    await c3.start();
    await waitFor(() => st3.some((s) => s.state === 'error' && s.code === 'connect'), 3000, 'connect timeout');
  } finally {
    c3.stop();
    await never.close();
  }
  await expectNoLeaks(before, assert);
});

test('Kick: stop() is immediate, final and silent', async () => {
  const before = handles();
  const pusher = await fakePusher();
  const client = new KickClient({ chatroomId: '42', pusherUrl: pusher.url, ...FAST });
  const statuses = collect(client, 'status');
  const msgs = collect(client, 'message');
  await client.start();
  await waitFor(() => statuses.some((s) => s.state === 'connected'), 3000, 'connected');
  client.stop();
  const n = statuses.length;
  pusher.sendAll(chatFrame({ id: 'late', content: 'too late', sender: { username: 'X' } }));
  await sleep(150);
  assert.equal(msgs.length, 0);
  assert.equal(statuses.length, n, 'no status after stop()');
  assert.equal(pusher.connections, 1, 'no reconnect after stop()');
  await pusher.close();
  await expectNoLeaks(before, assert);
});

test('Kick helpers: slug, content parsing, roles, frame parsing', () => {
  assert.equal(kickSlug(' https://kick.com/Some_Name?x=1 '), 'some-name');
  assert.equal(kickSlug('Trainwreckstv'), 'trainwreckstv');
  assert.deepEqual(parseKickContent('no emotes'), { text: 'no emotes', emotes: [], urls: {} });
  const many = parseKickContent(Array.from({ length: 10 }, (_, i) => `[emote:${i + 1}:E${i}]`).join(' '));
  assert.equal(many.emotes.length, 8, 'at most 8 ranges, the rest stays readable text');
  assert.ok(many.text.includes('E9'));
  assert.equal(parseKickContent('[emote:5: ]').text, 'emote');
  assert.deepEqual(rolesFromIdentity({ badges: [{ type: 'OG' }, { type: 'host' }] }), { broadcaster: true, moderator: false, vip: false, subscriber: true });
  assert.deepEqual(rolesFromIdentity(null), { broadcaster: false, moderator: false, vip: false, subscriber: false });
  assert.equal(parseChatFrame({ event: 'pusher:ping' }, 1), null);
  assert.equal(parseChatFrame({ event: 'x\\ChatMessageEvent', data: { content: 'object data', sender: { username: 'A' } } }, 5).text, 'object data');
  assert.equal(parseChatFrame({ event: 'App\\Events\\ChatMessageEvent', data: { content: 'x', sender: { username: 'A', identity: { color: 'red' } } } }, 5).color, null);
  assert.ok(PUSHER_URL.startsWith('wss://ws-us2.pusher.com/app/32cbd69e4b950bf97679?protocol=7'));
});
