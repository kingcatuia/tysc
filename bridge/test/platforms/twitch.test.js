import test from 'node:test';
import assert from 'node:assert/strict';
import { TwitchClient, parseEmotesTag, parseIrcLine, unescapeTag } from '../../src/platforms/twitch.js';
import { collect, expectNoLeaks, fakeTcpServer, handles, waitFor } from '../helpers.js';

test('IRC line parsing and tag unescaping', () => {
  assert.equal(unescapeTag('a\\sb\\:c\\\\d\\nE\\'), 'a b;c\\d\nE');
  const m = parseIrcLine('@display-name=Ng\\sDùng;color=#FF4500;emotes= :nick!nick@nick.tmi.twitch.tv PRIVMSG #chan :hello :) world');
  assert.equal(m.command, 'PRIVMSG');
  assert.equal(m.prefix, 'nick!nick@nick.tmi.twitch.tv');
  assert.deepEqual(m.params, ['#chan', 'hello :) world']);
  assert.equal(m.tags['display-name'], 'Ng Dùng');
  assert.equal(parseIrcLine('PING :tmi.twitch.tv').params[0], 'tmi.twitch.tv');
  assert.equal(parseIrcLine('@broken'), null);
  assert.equal(parseIrcLine(''), null);
});

test('emote tag positions are code points and are converted to UTF-16', () => {
  const smile = String.fromCodePoint(0x1f600); // 1 code point, 2 UTF-16 units
  const text = smile + ' Kappa ' + smile + ' LUL';
  // code point indices: smile=0, space=1, Kappa=2-6, space=7, smile=8, space=9, LUL=10-12
  const r = parseEmotesTag('25:2-6/425618:10-12', text);
  assert.equal(r.length, 2);
  assert.equal(text.slice(r[0].start, r[0].end + 1), 'Kappa');
  assert.equal(text.slice(r[1].start, r[1].end + 1), 'LUL');
  assert.deepEqual(parseEmotesTag('25:5-99', 'short'), []);
  assert.deepEqual(parseEmotesTag('x', 'abc'), []);
});

/** Starts the fake IRC server and a client connected to it. */
async function setup(t, extra = {}) {
  /** @type {any[]} */
  const conns = [];
  const srv = await fakeTcpServer((conn) => conns.push(conn));
  const client = new TwitchClient(
    { channel: '#MyChannel', host: '127.0.0.1', port: srv.port, tls: false, backoff: [20, 20], staleCheckMs: 20, ...extra },
    { emotes: extra.emotes },
  );
  t.after(async () => {
    client.stop();
    await srv.close();
  });
  return { srv, conns, client, status: collect(client, 'status'), messages: collect(client, 'message') };
}

test('connects, registers anonymously, joins and parses chat', async (t) => {
  const before = handles();
  const { srv, conns, client, status, messages } = await setup(t);
  await client.start();
  await waitFor(() => conns[0]?.lines.length >= 4, 2000, 'registration lines');
  const lines = conns[0].lines;
  assert.equal(lines[0], 'CAP REQ :twitch.tv/tags twitch.tv/commands twitch.tv/membership');
  assert.equal(lines[1], 'PASS oauth:anonymous');
  assert.match(lines[2], /^NICK justinfan\d{5}$/);
  assert.equal(lines[3], 'JOIN #mychannel');
  assert.equal(status[0].state, 'connecting');

  conns[0].send(':tmi.twitch.tv 001 justinfan12345 :Welcome');
  conns[0].send(':justinfan12345.tmi.twitch.tv 366 justinfan12345 #mychannel :End of /NAMES list');
  await waitFor(() => client.state === 'connected', 2000, 'connected');
  assert.equal(status.at(-1).label, 'mychannel');

  conns[0].send('PING :tmi.twitch.tv');
  await waitFor(() => lines.includes('PONG :tmi.twitch.tv'), 2000, 'PONG');

  const smile = String.fromCodePoint(0x1f600);
  conns[0].send(
    `@badges=moderator/1,subscriber/12;color=#FF4500;display-name=Ng\\sDùng;emotes=25:7-11;id=abc-1;mod=1;room-id=555;subscriber=1;tmi-sent-ts=1733300000123 ` +
      `:nguoi_dung!nguoi_dung@nguoi_dung.tmi.twitch.tv PRIVMSG #mychannel :${smile} Chào ${'Kappa'}`,
  );
  // chat of a different channel and a line without tags
  conns[0].send(':other!other@other.tmi.twitch.tv PRIVMSG #elsewhere :ignored');
  conns[0].send(':viewer2!viewer2@viewer2.tmi.twitch.tv PRIVMSG #mychannel :plain text');
  await waitFor(() => messages.length >= 2, 2000, 'two messages');
  const m = messages[0];
  assert.equal(m.platform, 'twitch');
  assert.equal(m.id, 'abc-1');
  assert.equal(m.login, 'nguoi_dung');
  assert.equal(m.name, 'Ng Dùng');
  assert.equal(m.color, '#FF4500');
  assert.deepEqual(m.roles, { broadcaster: false, moderator: true, vip: false, subscriber: true });
  assert.equal(m.ts, 1733300000123);
  assert.equal(m.text.slice(m.emotes[0].start, m.emotes[0].end + 1), 'Kappa');
  assert.match(m.emoteUrls.Kappa, /static-cdn\.jtvnw\.net\/emoticons\/v2\/25\/static\/dark\/1\.0$/);
  assert.equal(messages[1].name, 'viewer2');
  assert.equal(messages[1].color, null);

  client.stop();
  assert.equal(client.state, 'idle');
  await waitFor(() => conns[0].socket.destroyed, 2000, 'socket closed by stop()');
  await srv.close();
  await expectNoLeaks(before, assert);
});

test('/me action messages are unwrapped', async (t) => {
  const { srv, conns, client, messages } = await setup(t);
  await client.start();
  await waitFor(() => conns[0], 2000, 'connection');
  const soh = String.fromCharCode(1);
  conns[0].send(`@emotes=25:6-10 :a!a@a.tmi.twitch.tv PRIVMSG #mychannel :${soh}ACTION waves Kappa${soh}`);
  await waitFor(() => messages.length === 1, 2000, 'message');
  assert.equal(messages[0].action, true);
  assert.equal(messages[0].text, 'waves Kappa');
  assert.equal(messages[0].text.slice(messages[0].emotes[0].start, messages[0].emotes[0].end + 1), 'Kappa');
  conns[0].send(`@emotes=25:14-18 :a!a@a.tmi.twitch.tv PRIVMSG #mychannel :${soh}ACTION waves Kappa${soh}`);
  await waitFor(() => messages.length === 2, 2000, 'second message');
  assert.equal(messages[1].text.slice(messages[1].emotes[0].start, messages[1].emotes[0].end + 1), 'Kappa');
});

test('reconnects with back-off after the server drops the connection, and on RECONNECT', async (t) => {
  const before = handles();
  const { srv, conns, client, status } = await setup(t);
  await client.start();
  await waitFor(() => conns.length === 1 && conns[0].lines.length >= 4, 2000, 'first connection');
  conns[0].send(':x 366 n #mychannel :End');
  await waitFor(() => client.state === 'connected', 2000, 'connected');
  conns[0].socket.destroy();
  await waitFor(() => status.some((s) => s.state === 'error' && s.code === 'network'), 2000, 'network error status');
  await waitFor(() => conns.length === 2, 2000, 'second connection');
  conns[1].send(':x 366 n #mychannel :End');
  await waitFor(() => client.state === 'connected', 2000, 'connected again');
  conns[1].send(':tmi.twitch.tv RECONNECT');
  await waitFor(() => conns.length === 3, 2000, 'third connection after RECONNECT');
  client.stop();
  await srv.close();
  await expectNoLeaks(before, assert);
});

test('stale connections are dropped and re-established', async (t) => {
  const { srv, conns, client } = await setup(t, { staleMs: 60, staleCheckMs: 15 });
  await client.start();
  await waitFor(() => conns.length === 1, 2000, 'first connection');
  await waitFor(() => conns.length >= 2, 3000, 'reconnect after silence');
  client.stop();
  await srv.close();
});

test('invalid channel names fail without any network access; suspended channels stop retrying', async (t) => {
  const c = new TwitchClient({ channel: 'not a channel!' });
  const st = collect(c, 'status');
  await c.start();
  assert.equal(st.at(-1).state, 'error');
  assert.equal(st.at(-1).code, 'bad_config');
  c.stop();

  const { srv, conns, client } = await setup(t);
  await client.start();
  await waitFor(() => conns[0], 2000, 'connection');
  conns[0].send('@msg-id=msg_channel_suspended :tmi.twitch.tv NOTICE #mychannel :This channel has been suspended.');
  await waitFor(() => client.code === 'user_not_found', 2000, 'suspended status');
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(conns.length, 1, 'no reconnect after a fatal notice');
  client.stop();
  await srv.close();
});

test('7TV emotes are added to the emote ranges', async (t) => {
  const emotes = {
    ensureGlobal() {},
    ensureChannel() {},
    annotate(text, taken) {
      const i = text.indexOf('catJAM');
      return i < 0 ? { ranges: [], urls: {} } : { ranges: [[i, i + 5]], urls: { catJAM: 'https://cdn.7tv.app/emote/x/1x.png' } };
    },
  };
  const { srv, conns, client, messages } = await setup(t, { emotes });
  await client.start();
  await waitFor(() => conns[0], 2000, 'connection');
  conns[0].send(':a!a@a.tmi.twitch.tv PRIVMSG #mychannel :hi catJAM');
  await waitFor(() => messages.length === 1, 2000, 'message');
  assert.deepEqual(messages[0].emotes, [{ start: 3, end: 8 }]);
  assert.equal(messages[0].emoteUrls.catJAM, 'https://cdn.7tv.app/emote/x/1x.png');
  client.stop();
  await srv.close();
});
