import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { gzipSync } from 'node:zlib';
import { WebSocketServer } from 'ws';
import { buildAck, buildEnterRoom, buildHeartbeat, decode, encode, gunzipIfNeeded, ProtoError } from '../../src/platforms/tiktokProto.js';
import {
  TikTokClient, buildWssUrl, emoteRange, extractUser, isValidUser, parseWebcastMessage, readableText, tiktokUser, STANDALONE_EMOTE_TEXT,
} from '../../src/platforms/tiktok.js';
import { collect, expectNoLeaks, fakeHttpServer, handles, sleep, waitFor } from '../helpers.js';

const ROOM = '7312345678901234567';
const LOG_ID = '9007199254740993'; // 2^53 + 1: must survive exactly

// ------------------------------------------------------------------------------------------------ frame builders
/** @param {{id?: number, nick?: string, uid?: string, follow?: number, hint?: string}} o */
const userMsg = (o) =>
  encode((w) => {
    if (o.id) w.uint64(1, o.id);
    if (o.nick) w.string(3, o.nick);
    if (o.uid) w.string(38, o.uid);
    if (o.follow) w.bytes(22, encode((x) => x.uint64(3, o.follow ?? 0)));
    if (o.hint) w.bytes(9, encode((x) => x.bytes(1, encode((b) => b.string(1, o.hint ?? '')))));
  });
const common = (/** @type {string | number} */ id) => encode((w) => w.uint64(2, BigInt(id)));
const image = (/** @type {string} */ url) => encode((i) => i.string(1, url));
/** @param {{id?: string, user: Buffer, text: string, emotes?: Array<{place: number, id: string, url: string}>}} o */
const chatPayload = (o) =>
  encode((w) => {
    if (o.id) w.bytes(1, common(o.id));
    w.bytes(2, o.user);
    w.string(3, o.text);
    for (const e of o.emotes ?? []) w.bytes(13, encode((x) => { x.uint64(1, e.place); x.bytes(2, encode((d) => { d.string(1, e.id); d.bytes(2, image(e.url)); })); }));
  });
/** @param {{id?: string, user: Buffer, name: string, count?: number, type?: number, repeatEnd?: number}} o */
const giftPayload = (o) =>
  encode((w) => {
    if (o.id) w.bytes(1, common(o.id));
    w.uint64(5, o.count ?? 1);
    w.bytes(7, o.user);
    if (o.repeatEnd) w.uint64(9, o.repeatEnd);
    w.bytes(15, encode((d) => { d.uint64(11, o.type ?? 1); d.string(16, o.name); }));
  });
const socialPayload = (/** @type {{id?: string, user: Buffer, key: string}} */ o) =>
  encode((w) => {
    w.bytes(1, encode((c) => { if (o.id) c.uint64(2, BigInt(o.id)); c.bytes(8, encode((t) => t.string(1, o.key))); }));
    w.bytes(2, o.user);
  });
const wrap = (/** @type {string} */ method, /** @type {Buffer} */ payload, wrapperId = 0) =>
  encode((w) => { w.string(1, method); w.bytes(2, payload); if (wrapperId) w.uint64(3, BigInt(wrapperId)); });
/** @param {Buffer[]} messages @param {{logId?: string, needsAck?: boolean, gzip?: boolean}} [o] */
const pushFrame = (messages, o = {}) => {
  const resp = encode((w) => { for (const m of messages) w.bytes(1, m); w.bytes(5, Buffer.from('ext-bytes')); if (o.needsAck) w.uint64(9, 1); });
  return encode((w) => { w.uint64(2, BigInt(o.logId ?? '1')); w.string(7, 'msg'); w.bytes(8, o.gzip === false ? resp : gzipSync(resp)); });
};

// ------------------------------------------------------------------------------------------------ fake TikTok
/** @param {{room?: any, status?: number, statusCode?: number, apiStatus?: number, page?: string, cookieOn?: string[], hits?: any[]}} [s] */
async function fakeApi(s = {}) {
  /** @type {any[]} */
  const hits = s.hits ?? [];
  const o = { room: ROOM, status: 2, cookieOn: ['/'], ...s, hits };
  const srv = await fakeHttpServer((req, res) => {
    hits.push(req.method + ' ' + req.url);
    const u = new URL(req.url ?? '/', 'http://x');
    /** @type {Record<string, string>} */
    const headers = { 'content-type': 'application/json' };
    if (o.cookieOn.includes(u.pathname)) headers['set-cookie'] = 'ttwid=tt-abc; Path=/; HttpOnly';
    if (u.pathname === '/api-live/user/room/') {
      res.writeHead(o.apiStatus ?? 200, headers);
      return res.end(JSON.stringify({ data: o.room === undefined ? {} : { user: { roomId: o.room, status: o.status } }, statusCode: o.statusCode ?? 0 }));
    }
    if (u.pathname.endsWith('/live')) {
      res.writeHead(200, { ...headers, 'content-type': 'text/html' });
      return res.end(o.page ?? '<html></html>');
    }
    res.writeHead(200, headers);
    res.end('{"status_code":0}');
  });
  return Object.assign(srv, { opts: o, hits });
}

async function fakeWs() {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(wss, 'listening');
  /** @type {Array<{ws: any, url: URL, headers: any, frames: any[]}>} */
  const conns = [];
  wss.on('connection', (ws, req) => {
    const c = { ws, url: new URL(req.url ?? '/', 'http://x'), headers: req.headers, frames: /** @type {any[]} */ ([]) };
    conns.push(c);
    ws.on('message', (d, isBinary) => {
      if (isBinary) c.frames.push(decode(d));
    });
    ws.on('error', () => {});
  });
  const port = /** @type {any} */ (wss.address()).port;
  return {
    port,
    base: `ws://127.0.0.1:${port}/webcast/im/ws_proxy/ws_reuse_supplement/`,
    conns,
    last: () => conns[conns.length - 1],
    send(/** @type {Buffer | string} */ data, i = conns.length - 1) {
      conns[i].ws.send(data);
    },
    dropAll() {
      for (const c of conns) c.ws.terminate();
    },
    async close() {
      for (const c of conns) c.ws.terminate();
      await new Promise((r) => wss.close(() => r(undefined)));
    },
  };
}

const FAST = { retryMs: 40, reconnectMs: 30, heartbeatMs: 5000, staleMs: 60000, staleCheckMs: 5000 };

test('TikTok: room lookup -> ttwid -> WebCast socket -> heartbeat + enter room -> chat / emote / gift / follow, acks, dedupe', async () => {
  const before = handles();
  const api = await fakeApi();
  const ws = await fakeWs();
  const client = new TikTokClient({ channel: '@Some.User', apiBase: api.url, wssBase: ws.base, ...FAST });
  const statuses = collect(client, 'status');
  const msgs = collect(client, 'message');
  try {
    await client.start();
    await waitFor(() => ws.conns.length === 1 && ws.last().frames.length >= 2, 3000, 'heartbeat + enter-room frames');
    assert.ok(api.hits[0].startsWith('GET /api-live/user/room/?aid=1988&sourceType=54&uniqueId=some.user'));
    const c = ws.last();
    assert.equal(c.url.searchParams.get('room_id'), ROOM);
    assert.equal(c.url.searchParams.get('aid'), '1988');
    assert.equal(c.url.searchParams.get('compress'), 'gzip');
    assert.equal(c.url.searchParams.get('resp_content_type'), 'protobuf');
    assert.equal(c.url.searchParams.get('history_comment_count'), '6');
    assert.match(c.headers.cookie, /ttwid=tt-abc/);
    assert.match(c.headers['user-agent'], /Mozilla/);
    assert.equal(c.headers.origin, api.url);
    const [hb, enter] = c.frames;
    assert.equal(hb.string(7), 'hb');
    assert.equal(hb.message(8).idString(1), ROOM);
    assert.equal(enter.string(7), 'im_enter_room');
    assert.equal(enter.message(8).idString(1), ROOM);
    assert.equal(enter.message(8).varint(4), 12);
    assert.equal(enter.message(8).string(5), 'audience');
    assert.equal(statuses.at(-1).state, 'connecting', 'not connected before TikTok answered');

    const alice = userMsg({ id: 11, nick: 'Nguyễn Văn A', uid: 'nva', follow: 1, hint: 'subscriber badge' });
    const bob = userMsg({ nick: 'Bob', uid: 'bobby', hint: 'moderator_badge' });
    ws.send(pushFrame([
      wrap('WebcastChatMessage', chatPayload({ id: '1001', user: alice, text: 'xin chào [rose] 😀', emotes: [{ place: 10, id: 'e1', url: 'https://p16.example/rose.png' }] })),
      wrap('WebcastChatMessage', chatPayload({ id: '1001', user: alice, text: 'xin chào [rose] 😀' })),
      wrap('WebcastEmoteChatMessage', encode((w) => { w.bytes(1, common('1002')); w.bytes(2, bob); w.bytes(3, encode((d) => { d.string(1, 'sticker1'); d.bytes(2, image('https://p16.example/sticker.png')); })); })),
      wrap('WebcastGiftMessage', giftPayload({ id: '1003', user: alice, name: 'Rose', count: 3, type: 1, repeatEnd: 0 })),
      wrap('WebcastGiftMessage', giftPayload({ id: '1004', user: alice, name: 'Rose', count: 5, type: 1, repeatEnd: 1 })),
      wrap('WebcastGiftMessage', giftPayload({ id: '1005', user: bob, name: 'Galaxy', count: 0, type: 2 })),
      wrap('WebcastSocialMessage', socialPayload({ id: '1006', user: bob, key: 'pm_main_follow_message_viewer_2' })),
      wrap('WebcastSocialMessage', socialPayload({ id: '1007', user: bob, key: 'pm_mt_guidance_share' })),
      wrap('WebcastLikeMessage', Buffer.from([1, 2, 3])),
      wrap('WebcastChatMessage', Buffer.from([0xff, 0xff, 0xff])),
      wrap('WebcastChatMessage', chatPayload({ user: bob, text: 'only the wrapper has an id' }), 5555),
    ], { needsAck: true, logId: LOG_ID }));
    await waitFor(() => msgs.length === 6, 3000, 'six events');
    await waitFor(() => c.frames.some((f) => f.string(7) === 'ack'), 3000, 'ack');

    assert.deepEqual(msgs.map((m) => m.kind), ['chat', 'chat', 'gift', 'gift', 'follow', 'chat']);
    assert.equal(statuses.at(-1).state, 'connected');
    const [chat, emote, g1, g2, follow, last] = msgs;
    assert.equal(chat.platform, 'tiktok');
    assert.equal(chat.text, 'xin chào [rose] 😀');
    assert.deepEqual(chat.emotes, [{ start: 9, end: 14 }], 'the [rose] token, found through the bracket before the place');
    assert.deepEqual(chat.emoteUrls, { '[rose]': 'https://p16.example/rose.png' });
    assert.equal(chat.id, '1001');
    assert.equal(chat.name, 'Nguyễn Văn A');
    assert.equal(chat.login, 'nva');
    assert.equal(chat.roles.follower, true);
    assert.equal(chat.roles.subscriber, true);
    assert.equal(chat.roles.moderator, false);
    assert.equal(emote.text, STANDALONE_EMOTE_TEXT);
    assert.deepEqual(emote.emotes, [{ start: 0, end: 6 }]);
    assert.deepEqual(emote.emoteUrls, { '[emote]': 'https://p16.example/sticker.png' });
    assert.equal(emote.roles.moderator, true);
    assert.equal(emote.roles.follower, false);
    assert.equal(g1.name, 'Nguyễn Văn A');
    assert.equal(g1.text, 'Rose');
    assert.equal(g1.count, 5, 'only the end of the streak is announced');
    assert.equal(g2.text, 'Galaxy');
    assert.equal(g2.count, 1, 'count is at least 1');
    assert.equal(follow.login, 'bobby');
    assert.equal(last.id, '5555', 'wrapper id is the fallback id');

    const ack = c.frames.find((f) => f.string(7) === 'ack');
    assert.equal(ack.string(6), 'pb');
    assert.equal(ack.idString(2), LOG_ID, 'the 64 bit log id is echoed exactly');
    assert.equal(ack.string(8), 'ext-bytes');
  } finally {
    client.stop();
    await Promise.all([api.close(), ws.close()]);
  }
  assert.equal(client.state, 'idle');
  await expectNoLeaks(before, assert);
});

test('TikTok: room lookup (status / user not found / page fallbacks / blocked) and ttwid cookie sources', async () => {
  const before = handles();
  /** @param {Parameters<typeof fakeApi>[0]} s */
  async function withApi(s, fn) {
    const api = await fakeApi(s);
    const client = new TikTokClient({ channel: 'someone', apiBase: api.url });
    try {
      return await fn(client, api);
    } finally {
      client.stop();
      await api.close();
    }
  }
  /** @param {Promise<any>} p */
  const err = (p) => p.then(() => null, (e) => e);

  assert.equal(await withApi({}, (c) => c.resolveRoom()), ROOM);
  let e = await withApi({ status: 4 }, (c) => err(c.resolveRoom()));
  assert.deepEqual([e.code, e.state], ['not_live', 'offline']);
  e = await withApi({ statusCode: 19881007, room: undefined }, (c) => err(c.resolveRoom()));
  assert.deepEqual([e.code, e.state], ['user_not_found', 'error']);
  e = await withApi({ apiStatus: 403 }, (c) => err(c.resolveRoom()));
  assert.deepEqual([e.code, e.state], ['blocked', 'error']);
  assert.equal(await withApi({ room: '0', page: '<html>..."roomId":"555"...</html>' }, (c) => c.resolveRoom()), '555');
  assert.equal(await withApi({ room: undefined, page: '<a href="x?room_id=777&a=1">' }, (c) => c.resolveRoom()), '777');
  e = await withApi({ room: undefined, page: '<html>"roomId":"0"</html>' }, (c) => err(c.resolveRoom()));
  assert.deepEqual([e.code, e.state], ['no_live_room', 'offline']);

  // ttwid: first page, then the live page, then the register API, else "blocked"
  assert.equal(await withApi({ cookieOn: ['/'] }, (c) => c.fetchTtwid()), 'tt-abc');
  assert.equal(await withApi({ cookieOn: ['/@someone/live'] }, (c) => c.fetchTtwid()), 'tt-abc');
  assert.equal(await withApi({ cookieOn: ['/ttwid/union/register/'] }, async (c, api) => {
    const v = await c.fetchTtwid();
    assert.ok(api.hits.some((h) => h === 'POST /ttwid/union/register/'));
    return v;
  }), 'tt-abc');
  e = await withApi({ cookieOn: [] }, (c) => err(c.fetchTtwid()));
  assert.deepEqual([e.code, e.state], ['blocked', 'error']);
  await expectNoLeaks(before, assert);
});

test('TikTok: the end of the live (control message) is reported as offline and the room is looked up again', async () => {
  const before = handles();
  const api = await fakeApi();
  const ws = await fakeWs();
  const client = new TikTokClient({ channel: 'someone', apiBase: api.url, wssBase: ws.base, ...FAST });
  const statuses = collect(client, 'status');
  try {
    await client.start();
    await waitFor(() => ws.conns.length === 1 && ws.last().frames.length >= 2, 3000, 'socket');
    ws.send(pushFrame([wrap('WebcastControlMessage', encode((w) => w.uint64(2, 1)))]));
    await waitFor(() => statuses.at(-1)?.state === 'connected', 3000, 'connected (control action 1 is not the end)');
    ws.send(pushFrame([wrap('WebcastControlMessage', encode((w) => w.uint64(2, 3)))]));
    await waitFor(() => statuses.some((s) => s.state === 'offline' && s.code === 'not_live'), 3000, 'offline after the end');
    api.opts.status = 1; // the stream really is over now
    const roomHits = () => api.hits.filter((h) => h.startsWith('GET /api-live/user/room/')).length;
    const n = roomHits();
    await waitFor(() => roomHits() > n, 3000, 'room looked up again');
    await waitFor(() => statuses.at(-1).state === 'offline' && statuses.at(-1).code === 'not_live', 3000, 'still offline');
    assert.equal(ws.conns.length, 1, 'no new socket while the user is offline');
  } finally {
    client.stop();
    await Promise.all([api.close(), ws.close()]);
  }
  await expectNoLeaks(before, assert);
});

test('TikTok: heartbeats are repeated; a silent socket is replaced; a dropped live socket reconnects to the same room', async () => {
  const before = handles();
  const api = await fakeApi();
  const ws = await fakeWs();
  const client = new TikTokClient({ channel: 'someone', apiBase: api.url, wssBase: ws.base, ...FAST, heartbeatMs: 30, staleMs: 400, staleCheckMs: 30 });
  const statuses = collect(client, 'status');
  try {
    await client.start();
    await waitFor(() => ws.conns.length === 1 && ws.last().frames.filter((f) => f.string(7) === 'hb').length >= 4, 3000, 'repeated heartbeats');
    ws.send(pushFrame([])); // some data: connected
    await waitFor(() => statuses.at(-1)?.state === 'connected', 3000, 'connected');
    ws.dropAll();
    await waitFor(() => statuses.some((s) => s.state === 'error' && s.code === 'network'), 3000, 'error after the drop');
    await waitFor(() => ws.conns.length === 2, 3000, 'second socket');
    const roomHits = () => api.hits.filter((h) => h.startsWith('GET /api-live/user/room/')).length;
    assert.equal(roomHits(), 1, 'same room, no new lookup');
    assert.equal(ws.last().url.searchParams.get('room_id'), ROOM);
    // the second socket never receives data: it is dropped as stale ... and since it never connected the room is looked up again
    await waitFor(() => ws.conns.length === 3, 4000, 'third socket after the stale one');
    assert.ok(roomHits() >= 2, 'a socket that never delivered data makes the client look the room up again');
    assert.ok(statuses.some((s) => s.detail === 'no data for too long' || s.code === 'network' || s.code === 'connect'));
  } finally {
    client.stop();
    await Promise.all([api.close(), ws.close()]);
  }
  await expectNoLeaks(before, assert);
});

test('TikTok: noise never breaks the connection (random bytes, truncated gzip, text frames, bad protobuf)', async () => {
  const before = handles();
  const api = await fakeApi();
  const ws = await fakeWs();
  const client = new TikTokClient({ channel: 'someone', apiBase: api.url, wssBase: ws.base, ...FAST });
  const msgs = collect(client, 'message');
  const statuses = collect(client, 'status');
  try {
    await client.start();
    await waitFor(() => ws.conns.length === 1, 3000, 'socket');
    await waitFor(() => ws.last().frames.length >= 2, 3000, 'handshake frames');
    ws.send(Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01]));
    ws.send('this is a text frame');
    const good = pushFrame([wrap('WebcastChatMessage', chatPayload({ id: '1', user: userMsg({ nick: 'N', uid: 'n' }), text: 'x' }))]);
    const truncated = encode((w) => { w.string(7, 'msg'); w.bytes(8, gzipSync(Buffer.from('hello world, this is long enough')).subarray(0, 14)); });
    ws.send(truncated);
    ws.send(Buffer.from([0x0a, 0x7f, 0x01]));
    ws.send(good);
    await waitFor(() => msgs.length === 1, 3000, 'the valid message after the noise');
    assert.equal(msgs[0].text, 'x');
    assert.equal(statuses.at(-1).state, 'connected');
    assert.equal(ws.conns.length, 1);
  } finally {
    client.stop();
    await Promise.all([api.close(), ws.close()]);
  }
  await expectNoLeaks(before, assert);
});

test('TikTok: error states (bad user, API refused, unreachable) and a silent stop()', async () => {
  const before = handles();
  const bad = new TikTokClient({ channel: 'not valid!' });
  const st = collect(bad, 'status');
  await bad.start();
  assert.equal(st[0].code, 'bad_config');
  bad.stop();

  const api = await fakeApi({ apiStatus: 429 });
  const c = new TikTokClient({ channel: 'someone', apiBase: api.url, ...FAST });
  const s2 = collect(c, 'status');
  await c.start();
  await waitFor(() => s2.some((s) => s.code === 'blocked'), 3000, 'blocked');
  const n = api.hits.length;
  await waitFor(() => api.hits.length > n, 3000, 'retry');
  c.stop();
  const m = api.hits.length;
  await sleep(120);
  assert.equal(api.hits.length, m, 'no request after stop()');
  await api.close();

  const dead = await fakeHttpServer(() => {});
  const url = dead.url;
  await dead.close();
  const d = new TikTokClient({ channel: 'someone', apiBase: url, ...FAST });
  const s3 = collect(d, 'status');
  await d.start();
  await waitFor(() => s3.some((s) => s.code === 'network'), 3000, 'network error');
  d.stop();
  await expectNoLeaks(before, assert);
});

test('TikTok protobuf: round trips, exact 64 bit values, malformed input, skipped wire types', () => {
  const big = 18446744073709551615n;
  const buf = encode((w) => {
    w.uint64(1, 150);
    w.uint64(2, big);
    w.uint64(3, BigInt(ROOM));
    w.string(4, 'xin chào 😀');
    w.bytes(5, encode((x) => x.string(1, 'inner')));
    w.string(6, 'a');
    w.string(6, 'b');
    w.bytes(7, Buffer.alloc(300, 7));
  });
  const m = decode(buf);
  assert.equal(m.varint(1), 150);
  assert.equal(m.idString(2), '18446744073709551615');
  assert.equal(m.bigint(2), big);
  assert.equal(m.idString(3), ROOM);
  assert.equal(m.string(4), 'xin chào 😀');
  assert.equal(m.message(5).string(1), 'inner');
  assert.deepEqual(m.strings(6), ['a', 'b']);
  assert.equal(m.bytes(7).length, 300);
  assert.equal(m.varint(99), 0);
  assert.equal(m.string(99), '');
  assert.equal(m.idString(99), '0');
  assert.equal(m.message(99).varint(1), 0);
  assert.deepEqual(m.messages(99), []);
  assert.equal(m.varint(4), 0, 'a string is not a varint');

  assert.throws(() => decode(Buffer.from([0x08])), ProtoError, 'truncated varint');
  assert.throws(() => decode(Buffer.from([0x0a, 0x05, 0x01])), ProtoError, 'truncated length');
  assert.throws(() => decode(Buffer.from([0x0a, 0xff, 0xff, 0xff, 0xff, 0x0f])), ProtoError, 'length over the limit');
  assert.throws(() => decode(Buffer.from([0x08, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01])), ProtoError, 'varint too long');
  let deep = encode((w) => w.string(1, 'x'));
  for (let i = 0; i < 70; i++) deep = encode((w) => w.bytes(1, deep));
  let node = decode(deep);
  assert.throws(() => {
    for (let i = 0; i < 70; i++) node = node.message(1);
  }, ProtoError, 'nesting is limited');

  // fixed32 (tag 0x0d), fixed64 (0x09) and a group (0x1b ... 0x1c) are skipped, the following field is still read
  const skipped = Buffer.concat([Buffer.from([0x0d, 1, 2, 3, 4]), Buffer.from([0x09, 1, 2, 3, 4, 5, 6, 7, 8]), Buffer.from([0x1b, 0x08, 0x01, 0x1c]), Buffer.from([0x10, 0x2a])]);
  assert.equal(decode(skipped).varint(2), 42);
  assert.equal(decode(Buffer.alloc(0)).varint(1), 0);

  const gz = gzipSync(Buffer.from('payload'));
  assert.equal(gunzipIfNeeded(gz).toString(), 'payload');
  assert.equal(gunzipIfNeeded(Buffer.from('plain')).toString(), 'plain');
  assert.throws(() => gunzipIfNeeded(gz.subarray(0, 10)));

  const hb = decode(buildHeartbeat('42'));
  assert.deepEqual([hb.string(6), hb.string(7), hb.message(8).varint(1)], ['pb', 'hb', 42]);
  assert.equal(decode(buildEnterRoom(ROOM)).message(8).string(9), '0');
  assert.equal(decode(buildAck(7, Buffer.from('x'))).idString(2), '7');
});

test('TikTok helpers: user names, wss url, readable text, emote ranges, users, message parsing', () => {
  assert.equal(tiktokUser(' @Some.User '), 'some.user');
  assert.equal(tiktokUser('https://www.tiktok.com/@Some.User/live?x=1'), 'some.user');
  assert.equal(isValidUser('some.user_1'), true);
  assert.equal(isValidUser('no spaces'), false);
  assert.equal(isValidUser(''), false);

  const url = new URL(buildWssUrl('123', { tz: 'Asia/Saigon', rtt: '150.000' }));
  assert.equal(url.origin + url.pathname, 'wss://webcast-ws.tiktok.com/webcast/im/ws_proxy/ws_reuse_supplement/');
  assert.deepEqual([...url.searchParams.keys()].slice(0, 3), ['version_code', 'device_platform', 'cookie_enabled']);
  assert.equal(url.searchParams.get('tz_name'), 'Asia/Saigon');
  assert.equal(url.searchParams.get('browser_platform'), 'Linux x86_64');
  assert.equal(url.searchParams.get('room_id'), '123');
  assert.equal(url.searchParams.get('last_rtt'), '150.000');
  assert.equal(url.searchParams.get('did_rule'), '3');
  assert.equal([...url.searchParams.keys()].length, 28);

  assert.equal(readableText('  hello  '), 'hello');
  assert.equal(readableText('😀😀😀😀'), '😀😀😀😀', 'emoji only messages are real text');
  assert.equal(readableText(String.fromCharCode(1, 2, 3, 4) + 'ab'), '', 'binary noise');
  assert.equal(readableText('����ab'), '', 'replacement characters from invalid UTF-8');
  assert.equal(readableText('   '), '');

  assert.deepEqual(emoteRange('a [rose] b', 3), [2, 7], 'place on the first letter after [');
  assert.deepEqual(emoteRange('a [rose] b', 2), [2, 7], 'place on [');
  assert.deepEqual(emoteRange('a [rose] b', 5), [2, 7], 'place inside the token');
  assert.deepEqual(emoteRange('abc', 1), [1, 1], 'single character');
  assert.deepEqual(emoteRange('a😀b', 1), [1, 2], 'a surrogate pair is never split');
  assert.deepEqual(emoteRange('a😀b', 2), [1, 2]);
  assert.equal(emoteRange('abc', 9), null);
  assert.equal(emoteRange('', 0), null);
  assert.equal(emoteRange('x [' + 'y'.repeat(60) + '] z', 5)?.[1] - 2 < 60, true, 'very long bracket spans are not emotes');

  assert.deepEqual(extractUser(decode(userMsg({ id: 77 }))).uniqueId, '77', 'numeric id as the last resort');
  assert.equal(extractUser(decode(userMsg({ nick: 'Nick' }))).uniqueId, 'Nick');
  assert.equal(extractUser(decode(userMsg({ uid: 'uid' }))).displayName, 'uid');
  assert.equal(extractUser(decode(Buffer.alloc(0))).displayName, 'Viewer');
  assert.equal(extractUser(decode(userMsg({ nick: 'N', hint: 'anchor' }))).roles.broadcaster, true);

  assert.equal(parseWebcastMessage('WebcastRoomUserSeqMessage', Buffer.from([1]), '1', 1), null);
  assert.equal(parseWebcastMessage('WebcastChatMessage', chatPayload({ user: userMsg({ nick: 'a' }), text: '   ' }), '0', 1), null, 'blank text');
  assert.equal(parseWebcastMessage('WebcastControlMessage', encode((w) => w.uint64(2, 3)), '0', 1)?.type, 'ended');
  const nested = encode((w) => { w.bytes(2, userMsg({ nick: 'N', uid: 'n' })); w.bytes(3, encode((x) => x.string(1, 'nested text'))); });
  assert.equal(parseWebcastMessage('WebcastChatMessage', nested, '9', 1)?.evt.text, 'nested text', 'text found in the nested field');
  assert.equal(parseWebcastMessage('WebcastChatMessage', nested, '9', 1)?.id, '9');
});
