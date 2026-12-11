import test from 'node:test';
import assert from 'node:assert/strict';
import {
  YouTubeClient, parseYouTubeSource, isLiveBroadcast, htmlIndicatesLive, extractLiveVideoId, continuationFromWatchPage,
  parseMessageRuns, rolesFromBadges, collectChat, spreadDelays, toMessage,
} from '../../src/platforms/youtube.js';
import { collect, expectNoLeaks, fakeHttpServer, handles, sleep, waitFor } from '../helpers.js';

const VID = 'liveVid_001';
const T0 = Date.now();

/** @param {string} id @param {string} text @param {Record<string, any>} [extra] */
const chat = (id, text, extra = {}) => ({
  addChatItemAction: {
    item: {
      liveChatTextMessageRenderer: {
        id, message: { runs: [{ text }] }, authorName: { simpleText: '@Alice' }, authorExternalChannelId: 'UCalice',
        timestampUsec: String((T0 + Number(id.replace(/\D/g, '')) * 100) * 1000), ...extra,
      },
    },
  },
});
/** @param {any[]} actions @param {string | null} cont */
const page = (actions, cont, timeoutMs = 3000) => ({
  continuationContents: { liveChatContinuation: { continuations: cont ? [{ timedContinuationData: { continuation: cont, timeoutMs } }] : [], actions } },
});
const liveHtml = `<html>"isLiveNow":true,"currentVideoEndpoint":{"watchEndpoint":{"videoId":"${VID}"}}</html>`;
const playerLive = JSON.stringify({ playabilityStatus: { status: 'OK' }, microformat: { playerMicroformatRenderer: { liveBroadcastDetails: { isLiveNow: true } } } });
const playerOff = JSON.stringify({ microformat: { playerMicroformatRenderer: { liveBroadcastDetails: { isLiveNow: false } } } });
const watchWithChat = `<html>..."liveChatRenderer":{"continuations":[{"reloadContinuationData":{"continuation":"CONT0"}}],"isReplay":false}...</html>`;

/**
 * Fake YouTube. `s` is a mutable scenario so a test can change the world while the client runs.
 * @param {{handleHtml?: string, handleStatus?: number, player?: string, watch?: string, chats?: Record<string, any>, log: any[]}} s
 */
async function fakeYouTube(s) {
  return fakeHttpServer((req, res, body) => {
    const u = new URL(req.url ?? '/', 'http://x');
    s.log.push({ method: req.method, path: u.pathname + u.search, headers: req.headers, body });
    const send = (/** @type {number} */ code, /** @type {string} */ text, type = 'application/json') => {
      res.writeHead(code, { 'content-type': type });
      res.end(text);
    };
    if (req.method === 'GET' && u.pathname.endsWith('/live')) return send(s.handleStatus ?? 200, s.handleHtml ?? liveHtml, 'text/html');
    if (req.method === 'GET' && u.pathname === '/watch') return send(200, s.watch ?? watchWithChat, 'text/html');
    if (req.method === 'POST' && u.pathname === '/youtubei/v1/player') return send(200, s.player ?? playerLive);
    if (req.method === 'POST' && u.pathname === '/youtubei/v1/live_chat/get_live_chat') {
      const j = JSON.parse(body);
      const key = j.continuation ?? 'ACTIVE:' + j.activeLiveChatId;
      const answer = s.chats?.[key];
      return answer === undefined ? send(200, JSON.stringify(page([], key))) : send(200, JSON.stringify(answer));
    }
    return send(404, 'nope', 'text/plain');
  });
}

const FAST = { pollMs: 20, retryMs: 40, spreadMs: 60 };

test('YouTube: @handle -> live video -> player -> watch page -> chat; backlog skipped, duplicates dropped, names / roles / emoji mapped', async () => {
  const before = handles();
  /** @type {any} */
  const s = { log: [] };
  s.chats = {
    CONT0: page([chat('1', 'old one'), chat('2', 'old two')], 'CONT1'),
    CONT1: page(
      [
        chat('2', 'old two'),
        chat('3', 'first new', { authorBadges: [{ liveChatAuthorBadgeRenderer: { tooltip: 'Moderator', icon: { iconType: 'MODERATOR' } } }, { liveChatAuthorBadgeRenderer: { tooltip: 'Member (2 months)' } }] }),
        chat('4', 'second new', { authorName: { simpleText: 'Bob' }, authorExternalChannelId: undefined, authorBadges: [{ liveChatAuthorBadgeRenderer: { icon: { iconType: 'OWNER' } } }] }),
      ],
      'CONT2',
    ),
    CONT2: page(
      [
        {
          addChatItemAction: {
            item: {
              liveChatTextMessageRenderer: {
                id: 'ChatId5', authorName: { simpleText: 'Carol' }, authorExternalChannelId: 'UCcarol',
                message: {
                  runs: [
                    { text: 'hi ' },
                    { emoji: { emojiId: 'UCx/abc', shortcuts: [':wave:'], isCustomEmoji: true, image: { thumbnails: [{ url: '//yt3.ggpht.com/small', width: 24 }, { url: 'https://yt3.ggpht.com/big=w48', width: 48 }, { url: 'https://x/e.svg', width: 99 }] } } },
                    { text: ' ' },
                    { emoji: { emojiId: '😀', shortcuts: [':grinning:'], image: { thumbnails: [{ url: 'https://x/u.png', width: 24 }] } } },
                  ],
                },
              },
            },
          },
        },
        { replaceChatItemAction: { replacementItem: { liveChatTextMessageRenderer: { id: 'blank', message: { runs: [{ text: '   ' }] } } } } },
      ],
      'CONT3',
    ),
  };
  const srv = await fakeYouTube(s);
  const client = new YouTubeClient({ channel: '@TestChan', baseUrl: srv.url, ...FAST });
  const statuses = collect(client, 'status');
  const msgs = collect(client, 'message');
  try {
    await client.start();
    await waitFor(() => msgs.length >= 3, 4000, 'three new messages');
    await sleep(150);
    assert.deepEqual(msgs.map((m) => m.text), ['first new', 'second new', 'hi :wave: 😀'], 'backlog (old one / old two) is skipped, the duplicate is dropped, blank text ignored');
    const [m1, m2, m3] = msgs;
    assert.equal(m1.platform, 'youtube');
    assert.equal(m1.kind, 'chat');
    assert.equal(m1.name, 'Alice', 'leading @ removed');
    assert.equal(m1.login, 'UCalice', 'channel id is the login');
    assert.equal(m1.roles.moderator, true);
    assert.equal(m1.roles.subscriber, true);
    assert.equal(m1.roles.broadcaster, false);
    assert.equal(m2.name, 'Bob');
    assert.equal(m2.login, 'Bob', 'no channel id -> name');
    assert.equal(m2.roles.broadcaster, true);
    assert.deepEqual(m3.emotes, [{ start: 3, end: 8 }]);
    assert.deepEqual(m3.emoteUrls, { ':wave:': 'https://yt3.ggpht.com/big=w48' });
    assert.equal(m3.id, 'ChatId5');
    assert.deepEqual(statuses.map((x) => x.state).slice(0, 2), ['connecting', 'connected']);
    assert.equal(statuses.at(-1).label, '@TestChan');

    const live = s.log.find((r) => r.path === '/@TestChan/live');
    assert.ok(live, 'the channel /live page was requested');
    assert.match(live.headers.cookie, /CONSENT=YES\+cb/);
    assert.match(live.headers.cookie, /SOCS=CAI/);
    const player = s.log.find((r) => r.path.startsWith('/youtubei/v1/player'));
    assert.equal(JSON.parse(player.body).videoId, VID);
    assert.equal(JSON.parse(player.body).context.client.clientName, 'WEB');
    assert.equal(player.headers['x-youtube-client-name'], '1');
    assert.equal(player.headers.origin, srv.url);
    assert.ok(player.headers.referer.endsWith('/watch?v=' + VID));
    const polls = s.log.filter((r) => r.path.startsWith('/youtubei/v1/live_chat/get_live_chat'));
    assert.equal(JSON.parse(polls[0].body).continuation, 'CONT0');
    assert.equal(JSON.parse(polls[1].body).continuation, 'CONT1');
  } finally {
    client.stop();
    // a request that was already on the wire when stop() was called may still reach the mock server a little later on a busy
    // machine: let it land first, then check that no *new* request starts. The mock server is always closed, even when this fails
    // (an open server would keep the test process alive and hang the whole run).
    await sleep(200);
    const n = s.log.length;
    await sleep(250);
    try {
      assert.equal(s.log.length, n, 'no request after stop()');
      assert.equal(client.state, 'idle');
    } finally {
      await srv.close();
    }
  }
  await expectNoLeaks(before, assert);
});

test('YouTube: a liveChatId in the player answer is used directly (activeLiveChatId)', async () => {
  const before = handles();
  /** @type {any} */
  const s = { log: [], player: JSON.stringify({ liveChatId: 'CHAT123', microformat: { x: { isLiveNow: true } } }) };
  s.chats = { 'ACTIVE:CHAT123': page([chat('1', 'backlog')], 'N1'), N1: page([chat('2', 'live one')], 'N2') };
  const srv = await fakeYouTube(s);
  const client = new YouTubeClient({ channel: `https://www.youtube.com/watch?v=${VID}`, baseUrl: srv.url, ...FAST });
  const msgs = collect(client, 'message');
  try {
    await client.start();
    await waitFor(() => msgs.length === 1, 3000, 'message');
    assert.equal(msgs[0].text, 'live one');
    assert.ok(!s.log.some((r) => r.path.endsWith('/live')), 'a video link never looks up a channel');
    assert.ok(!s.log.some((r) => r.method === 'GET' && r.path.startsWith('/watch')), 'the watch page is not needed when the player gives the chat id');
    assert.equal(JSON.parse(s.log.find((r) => r.path.includes('get_live_chat')).body).activeLiveChatId, 'CHAT123');
  } finally {
    client.stop();
    await srv.close();
  }
  await expectNoLeaks(before, assert);
});

test('YouTube: not live -> offline, keeps retrying and connects as soon as the stream starts', async () => {
  const before = handles();
  /** @type {any} */
  const s = { log: [], handleHtml: '<html>no live here</html>' };
  s.chats = { CONT0: page([], 'CONT1'), CONT1: page([chat('1', 'hello after start')], 'CONT2') };
  const srv = await fakeYouTube(s);
  const client = new YouTubeClient({ channel: '@TestChan', baseUrl: srv.url, ...FAST });
  const statuses = collect(client, 'status');
  const msgs = collect(client, 'message');
  try {
    await client.start();
    await waitFor(() => statuses.some((x) => x.state === 'offline' && x.code === 'no_live_room'), 3000, 'offline status');
    const first = s.log.length;
    await waitFor(() => s.log.length > first, 3000, 'retry');
    s.handleHtml = undefined; // the stream starts
    await waitFor(() => statuses.at(-1)?.state === 'connected', 3000, 'connected');
    assert.equal(statuses.at(-1).code, '');
    await waitFor(() => msgs.length === 1, 3000, 'first message after the start');
    assert.equal(msgs[0].text, 'hello after start');
  } finally {
    client.stop();
    await srv.close();
  }
  await expectNoLeaks(before, assert);
});

test('YouTube: error mapping (not_live for video links, no_live_chat, user_not_found, blocked, network, bad_config)', async () => {
  const before = handles();
  /** @type {any} */
  const s = { log: [], player: playerOff, watch: '<html>plain watch page</html>' };
  const srv = await fakeYouTube(s);
  /** @param {Record<string, any>} options @param {(st: any) => boolean} pred */
  async function run(options, pred) {
    const client = new YouTubeClient({ baseUrl: srv.url, ...FAST, ...options });
    const statuses = collect(client, 'status');
    try {
      await client.start();
      await waitFor(() => statuses.some(pred), 3000, JSON.stringify(options));
      return statuses.find(pred);
    } finally {
      client.stop();
    }
  }
  assert.equal((await run({ channel: VID }, (x) => x.state === 'offline' && x.code === 'not_live')).label, VID);
  s.player = playerLive;
  await run({ channel: VID }, (x) => x.state === 'error' && x.code === 'no_live_chat');
  s.handleStatus = 404;
  await run({ channel: '@Nobody' }, (x) => x.state === 'error' && x.code === 'user_not_found');
  s.handleStatus = 429;
  await run({ channel: '@Nobody' }, (x) => x.state === 'error' && x.code === 'blocked');
  s.handleStatus = 503;
  await run({ channel: '@Nobody' }, (x) => x.state === 'error' && x.code === 'network' && x.detail === 'HTTP 503');
  const none = new YouTubeClient({ channel: '', baseUrl: srv.url });
  const st = collect(none, 'status');
  await none.start();
  assert.equal(st[0].code, 'bad_config');
  const before2 = s.log.length;
  await sleep(60);
  assert.equal(s.log.length, before2, 'bad config never sends a request');
  none.stop();
  const dead = await fakeHttpServer(() => {});
  const deadUrl = dead.url;
  await dead.close();
  assert.equal((await run({ channel: '@Nobody', baseUrl: deadUrl }, (x) => x.code === 'network')).state, 'error');
  await srv.close();
  await expectNoLeaks(before, assert);
});

test('YouTube: when the chat stops returning a continuation the stream is looked up again (broadcast ended)', async () => {
  const before = handles();
  /** @type {any} */
  const s = { log: [] };
  s.chats = { CONT0: page([chat('1', 'backlog')], 'CONT1'), CONT1: page([], null) };
  const srv = await fakeYouTube(s);
  const client = new YouTubeClient({ channel: '@TestChan', baseUrl: srv.url, ...FAST });
  const statuses = collect(client, 'status');
  try {
    await client.start();
    await waitFor(() => statuses.some((x) => x.state === 'connected'), 3000, 'connected');
    s.handleHtml = '<html>offline now</html>';
    await waitFor(() => statuses.some((x) => x.state === 'offline' && x.code === 'no_live_room'), 3000, 'offline after the end');
  } finally {
    client.stop();
    await srv.close();
  }
  await expectNoLeaks(before, assert);
});

test('YouTube helpers: source parsing, live detection, continuation lookup, runs, badges, walking', () => {
  assert.deepEqual(parseYouTubeSource('@TestChan'), { kind: 'path', path: '/@TestChan', label: '@TestChan' });
  assert.deepEqual(parseYouTubeSource('https://youtu.be/abcDEF12345?t=3'), { kind: 'video', videoId: 'abcDEF12345', label: 'abcDEF12345' });
  assert.deepEqual(parseYouTubeSource('https://www.youtube.com/live/abcDEF12345'), { kind: 'video', videoId: 'abcDEF12345', label: 'abcDEF12345' });
  assert.equal(parseYouTubeSource('https://www.youtube.com/@Some.Name/streams').path, '/@Some.Name');
  assert.equal(parseYouTubeSource('UCabcdefghijklmnopqrstuv').path, '/channel/UCabcdefghijklmnopqrstuv');
  assert.equal(parseYouTubeSource('not a channel!').kind, 'invalid');
  assert.equal(parseYouTubeSource('   ').kind, 'none');
  assert.equal(parseYouTubeSource('@Kênh.Việt').path, '/@K%C3%AAnh.Vi%E1%BB%87t');

  assert.equal(isLiveBroadcast('"isLiveNow":true'), true);
  assert.equal(isLiveBroadcast('"isLiveNow":true,"isUpcoming":true'), false);
  assert.equal(isLiveBroadcast('"isLiveContent":true,"isLiveNow":false'), false, 'a finished stream is not live');
  assert.equal(isLiveBroadcast('{}'), false);
  assert.equal(htmlIndicatesLive('x BADGE_STYLE_TYPE_LIVE_NOW y'), true);
  assert.equal(htmlIndicatesLive('<html></html>'), false);
  assert.equal(extractLiveVideoId('"currentVideoEndpoint":{"watchEndpoint":{"videoId":"aaaaaaaaaaa"}} "videoId":"bbbbbbbbbbb"'), 'aaaaaaaaaaa');
  assert.equal(extractLiveVideoId('"isLiveNow":true, "x":1, "videoId":"ccccccccccc"'), 'ccccccccccc');
  assert.equal(extractLiveVideoId('"videoId":"ddddddddddd"'), 'ddddddddddd');
  assert.equal(extractLiveVideoId('nothing', 'https://www.youtube.com/watch?v=eeeeeeeeeee'), 'eeeeeeeeeee');
  assert.equal(extractLiveVideoId('nothing'), null);

  assert.equal(continuationFromWatchPage('..."liveChatRenderer":{"x":1,"reloadContinuationData":{"continuation":"TOKEN"}}'), 'TOKEN');
  assert.equal(continuationFromWatchPage('..."liveChatRenderer":{"isReplay":true,"reloadContinuationData":{"continuation":"TOKEN"}}'), null, 'replays are not live chat');
  assert.equal(continuationFromWatchPage('<html></html>'), null);

  assert.deepEqual(parseMessageRuns({ message: { simpleText: 'plain' } }), { text: 'plain', emotes: [], urls: {} });
  assert.deepEqual(parseMessageRuns({}), { text: '', emotes: [], urls: {} });
  const noUrl = parseMessageRuns({ message: { runs: [{ emoji: { emojiId: 'UCx/y' } }, { text: '!' }] } });
  assert.equal(noUrl.text, ':emoji:!');
  assert.deepEqual(noUrl.emotes, [], 'no image -> readable text but no emote range');
  assert.equal(parseMessageRuns({ message: { runs: [{ emoji: { emojiId: 'smile_id', image: { thumbnails: [{ url: 'https://a/b.png', width: 1 }] } } }] } }).text, ':smile_id:');

  assert.deepEqual(rolesFromBadges([{ liveChatAuthorBadgeRenderer: { tooltip: 'Verified', icon: { iconType: 'VERIFIED' } } }]), { broadcaster: false, moderator: false, subscriber: false });
  assert.deepEqual(rolesFromBadges(undefined), { broadcaster: false, moderator: false, subscriber: false });

  const walked = collectChat({ a: [{ b: chat('7', 'x') }, { c: { timedContinuationData: { continuation: 'K', timeoutMs: '5000' } } }], d: chat('8', 'y') });
  assert.deepEqual(walked.items.map((i) => i.id), ['7', '8']);
  assert.deepEqual(walked.next, { continuation: 'K', timeoutMs: 5000 });
  assert.equal(collectChat({ reloadContinuationData: { continuation: 'view-switch' } }).next, null, 'the "top chat" view switch is never followed');
  assert.equal(toMessage({ id: 'z', message: { runs: [{ text: '  ' }] } }, 1), null);
  assert.equal(toMessage({ id: 'z', message: { simpleText: 'hi' } }, 12345).evt.name, 'Viewer');
});

test('YouTube: batches are spread over time (source timestamps, gap cap, total <= 4 s) and never exceed the budget', () => {
  assert.deepEqual(spreadDelays([{ tsMs: 5 }]), [0]);
  assert.deepEqual(spreadDelays([]), []);
  assert.deepEqual(spreadDelays([{ tsMs: 1000 }, { tsMs: 1500 }, { tsMs: 2500 }]), [0, 500, 1500]);
  const capped = spreadDelays([{ tsMs: 0 }, { tsMs: 60000 }, { tsMs: 120000 }], 40000);
  assert.deepEqual(capped, [0, 10000, 20000], 'one silent minute does not delay the next message by a minute');
  const squeezed = spreadDelays([{ tsMs: 0 }, { tsMs: 9000 }, { tsMs: 18000 }]);
  assert.deepEqual(squeezed, [0, 2000, 4000], 'the whole batch fits in 4 s');
  const even = spreadDelays([{ tsMs: null }, { tsMs: null }, { tsMs: null }, { tsMs: null }]);
  assert.deepEqual(even, [0, 250, 500, 750]);
  const burst = spreadDelays(Array.from({ length: 100 }, () => ({ tsMs: 777 })));
  assert.equal(burst[0], 0);
  assert.ok(burst.at(-1) <= 4000);
  assert.ok(burst.every((d, i) => i === 0 || d >= burst[i - 1]));
});
