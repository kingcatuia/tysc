import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_PAYLOAD, buildScripteventCommand, colorHex, encodeAck, encodeHello, encodeMessage, encodeNotice, encodePing,
  encodeStatus, extractControlTokens, parseChatCommand, parseControl, sanitiseText,
} from '../src/protocol.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/wire.json', import.meta.url), 'utf8'));
const cp = (n) => String.fromCodePoint(n);
const AT = '\\' + 'u' + '0040';

test('golden message payloads match byte for byte', () => {
  for (const c of fx.messages) assert.equal(encodeMessage(c.input, c.options), c.payload, c.name);
});

test('golden status / hello / ping / ack / notice / command line', () => {
  assert.equal(encodeStatus(fx.status.input), fx.status.payload);
  assert.equal(encodeHello(fx.hello.input), fx.hello.payload);
  assert.equal(encodePing(fx.ping.input.now), fx.ping.payload);
  assert.equal(encodeAck(fx.ack.input.q), fx.ack.payload);
  assert.equal(encodeNotice(fx.notice.input.code, fx.notice.input.args), fx.notice.payload);
  assert.equal(buildScripteventCommand('tysc:msg', fx.messages[0].payload), fx.scriptevent_command_example);
});

test('control tokens: golden encode, decode and tolerant extraction from scoreboard listings', () => {
  for (const t of fx.control_tokens) {
    assert.equal('TYSC1.' + Buffer.from(t.json, 'utf8').toString('base64url') + '.' + t.q, t.token);
    const r = extractControlTokens(t.token);
    assert.equal(r.length, 1);
    assert.equal(r[0].q, t.q);
  }
  for (const o of fx.scoreboard_list_outputs) {
    assert.deepEqual(extractControlTokens(o.text).map((x) => x.q), o.expect_q, o.text.slice(0, 30));
  }
  const tokens = extractControlTokens(fx.control_tokens.map((t) => t.token).join(' '));
  assert.equal(tokens[0].control.a, 'set');
  assert.deepEqual(tokens[1].control.platforms, ['twitch', 'youtube']);
  assert.equal(tokens[2].control.text, 'Xin chào từ Minecraft');
});

test('control tokens: garbage, wrong sequence number and unknown actions are ignored', () => {
  const good = fx.control_tokens[0];
  assert.deepEqual(extractControlTokens('TYSC1.@@@.3 TYSC1.abc.1 TYSC1..1'), []);
  assert.deepEqual(extractControlTokens(good.token.replace(/\.3$/, '.4')), []); // q inside != suffix
  const evil = 'TYSC1.' + Buffer.from('{"v":1,"q":9,"a":"format-disk"}').toString('base64url') + '.9';
  assert.deepEqual(extractControlTokens(evil), []);
  assert.equal(parseControl({ v: 2, q: 1, a: 'hello' }), null);
  assert.deepEqual(parseControl({ v: 1, q: 1, a: 'set', p: 'tt', gift: true, follow: false, ch: ' @user ' }),
    { q: 1, a: 'set', platform: 'tiktok', channel: '@user', gifts: true, follows: false });
  assert.deepEqual(parseControl({ v: 1, q: 2, a: 'stop', p: ['kk', 'zz', 'kk'] }), { q: 2, a: 'stop', platforms: ['kick'] });
});

test('sanitising: @ is escaped, section sign / controls / zero width removed', () => {
  const dirty = ['@all ', '§a', 'b', cp(7), cp(0x200b), cp(0x202e), cp(0xfeff), cp(0x2028), 'c', cp(0x9f), cp(0x34f), 'd'].join('');
  const payload = encodeMessage({ kind: 'chat', platform: 'twitch', id: 'x', login: 'l', name: 'n', text: dirty });
  assert.ok(payload.includes('"m":"' + AT + 'all abcd"'), payload);
  assert.ok(!payload.includes('@'));
  assert.ok(!payload.includes('§'));
  assert.equal(JSON.parse(payload).m, '@all abcd');
});

test('sanitising: CR/LF/TAB become spaces, NFC applied, blank messages dropped', () => {
  const t = 'a' + cp(13) + cp(10) + 'b' + cp(9) + 'c' + ' e' + cp(0x301);
  assert.equal(JSON.parse(encodeMessage({ kind: 'chat', platform: 'kick', text: t, name: 'x' })).m, 'a  b c é'.replace('é', cp(0xe9)));
  assert.equal(encodeMessage({ kind: 'chat', platform: 'kick', text: '  ' + cp(0x200b) + ' ', name: 'x' }), null);
  assert.equal(encodeMessage({ kind: 'chat', platform: 'nope', text: 'hi', name: 'x' }), null);
});

test('truncation is code point safe and adds one ellipsis', () => {
  const emoji = cp(0x1f600); // 2 UTF-16 units
  const r = sanitiseText('abcd' + emoji + emoji, 6);
  assert.equal(r.text, 'abcd…'); // the half pair is not kept
  assert.ok(r.truncated);
  assert.equal(sanitiseText('abc', 3).text, 'abc');
  assert.equal(sanitiseText('abcdef', 1).text, '…');
});

test('emote ranges follow removed characters, NFC composition and trimming', () => {
  // two removed chars before the emote shift it left by two
  const raw = '  ' + 'a' + cp(7) + cp(0x200b) + ' Kappa';
  const idx = raw.indexOf('Kappa');
  const r = sanitiseText(raw, 100, [{ start: idx, end: idx + 4 }]);
  assert.equal(r.text, 'a Kappa');
  assert.deepEqual(r.ranges, [[2, 6]]);
  assert.equal(r.text.slice(2, 7), 'Kappa');
  // decomposed "e + acute" becomes one unit
  const d = 'cafe' + cp(0x301) + ' LUL';
  const di = d.indexOf('LUL');
  const r2 = sanitiseText(d, 100, [[di, di + 2]]);
  assert.equal(r2.text.slice(r2.ranges[0][0], r2.ranges[0][1] + 1), 'LUL');
  // never half an emote: a range clipped by truncation is dropped
  assert.deepEqual(sanitiseText('hello Kappa', 8, [[6, 10]]).ranges, []);
  // overlapping / excessive ranges
  const many = Array.from({ length: 12 }, (_, i) => [i * 2, i * 2]);
  assert.equal(sanitiseText('abcdefghijklmnopqrstuvwx', 50, many).ranges.length, 8);
});

test('payload never exceeds the limit, even with many @ and a long name', () => {
  const msg = {
    kind: 'chat', platform: 'youtube', id: '@'.repeat(60), login: '@'.repeat(60), name: '@'.repeat(60),
    text: '@'.repeat(300), emotes: [{ start: 0, end: 3 }],
  };
  const p = encodeMessage(msg, { maxChars: 300 });
  assert.ok(p === null || p.length <= MAX_PAYLOAD);
  const normal = encodeMessage({ ...msg, id: 'a', login: 'b', name: 'c' }, { maxChars: 300 });
  assert.ok(normal.length <= MAX_PAYLOAD);
  assert.ok(JSON.parse(normal).m.endsWith('…'));
});

test('colour and roles helpers', () => {
  assert.equal(colorHex(0xff4500), 'FF4500');
  assert.equal(colorHex('#ff4500'), 'FF4500');
  assert.equal(colorHex('red'), '');
  assert.equal(colorHex(null), '');
  const p = JSON.parse(encodeMessage({ kind: 'chat', platform: 'twitch', name: 'n', text: 't', roles: { host: true, follower: true, subscriber: true, vip: true, moderator: true } }));
  assert.equal(p.r, 'fsvmh');
});

test('gift events carry the repeat count; follow events an empty text', () => {
  const g = JSON.parse(encodeMessage({ kind: 'gift', platform: 'tiktok', name: 'F', login: 'f', text: 'Rose', count: 0 }));
  assert.equal(g.k, 'g');
  assert.equal(g.x, 1);
  const f = JSON.parse(encodeMessage({ kind: 'follow', platform: 'tiktok', name: 'F', login: 'f', text: 'ignored' }));
  assert.equal(f.m, '');
  assert.equal(f.k, 'f');
  assert.equal(encodeMessage({ kind: 'follow', platform: 'tiktok', name: '', login: '' }), null);
});

test('status payload accepts unknown error codes as generic and unknown states as error', () => {
  const s = JSON.parse(encodeStatus({ platform: 'kick', state: 'weird', code: 'boom', detail: 'x@y', label: 'chan' }));
  assert.equal(s.s, 'error');
  assert.equal(s.c, 'generic');
  assert.equal(s.p, 'kk');
});

test('in-game chat commands', () => {
  assert.equal(parseChatCommand('hello world'), null);
  assert.deepEqual(parseChatCommand('!tysc').control, { q: 0, a: 'hello' });
  assert.deepEqual(parseChatCommand('!tysc start').control, { q: 0, a: 'start', platforms: null });
  assert.deepEqual(parseChatCommand('!STREAM stop Twitch yt').control, { q: 0, a: 'stop', platforms: ['twitch', 'youtube'] });
  assert.equal(parseChatCommand('!tysc test Xin chào   cả nhà').control.text, 'Xin chào cả nhà');
  assert.deepEqual(parseChatCommand('!tysc twitch MyChannel').control, { q: 0, a: 'set', platform: 'twitch', enabled: true, channel: 'MyChannel' });
  assert.deepEqual(parseChatCommand('!tysc enable tiktok off').control, { q: 0, a: 'set', platform: 'tiktok', enabled: false });
  assert.deepEqual(parseChatCommand('!tysc disable kick').control, { q: 0, a: 'set', platform: 'kick', enabled: false });
  assert.equal(parseChatCommand('!tysc start nonsense').ok, false);
  assert.equal(parseChatCommand('!tysc dance').ok, false);
  assert.equal(parseChatCommand('!tysc twitch').ok, false);
  assert.equal(parseChatCommand('!tyscfoo'), null);
});
