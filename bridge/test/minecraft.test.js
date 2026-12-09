import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';
import { Hub } from '../src/hub.js';
import { validateConfig } from '../src/config.js';
import { MinecraftServer } from '../src/minecraft.js';
import { expectNoLeaks, handles, sleep, waitFor } from './helpers.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/wire.json', import.meta.url), 'utf8'));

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

function makeHub(extra = {}) {
  const created = [];
  const hub = new Hub({
    config: validateConfig({ platforms: { twitch: { enabled: true, channel: 'mychannel' }, tiktok: { enabled: true, channel: 'tt', gifts: true } }, minecraft: { maxPerSecond: 6 } }),
    createClient: async (name, options) => {
      const c = new FakeClient(name, options);
      created.push(c);
      return c;
    },
    ...extra,
  });
  return { hub, created };
}

/** Fake Bedrock: connects as a WebSocket client, records frames, answers commands. */
async function bedrock(port, opts = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const frames = [];
  const commands = []; // commandLine strings in arrival order
  const requests = []; // raw request frames
  let list = opts.list ?? 'No tracked players';
  const api = {
    ws, frames, commands, requests,
    auto: opts.auto !== false,
    setList(text) {
      list = text;
    },
    respond(requestId, body = { statusCode: 0, statusMessage: 'ok' }) {
      ws.send(JSON.stringify({ header: { requestId, messagePurpose: 'commandResponse', version: 1, messageType: 'commandResponse' }, body }));
    },
    chat(sender, message, type = 'chat') {
      ws.send(JSON.stringify({ header: { eventName: 'PlayerMessage', messagePurpose: 'event', version: 1 }, body: { message, sender, type, receiver: '' } }));
    },
    close() {
      ws.terminate();
    },
  };
  ws.on('message', (d) => {
    const f = JSON.parse(String(d));
    frames.push(f);
    if (f.header.messagePurpose === 'commandRequest') {
      requests.push(f);
      commands.push(f.body.commandLine);
      if (api.auto) {
        const isList = f.body.commandLine.startsWith('scoreboard players list');
        api.respond(f.header.requestId, isList ? { statusCode: 0, statusMessage: list } : undefined);
      }
    }
  });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  return api;
}

async function setup(t, timing = {}, hubExtra = {}) {
  const { hub, created } = makeHub(hubExtra);
  const mc = new MinecraftServer({ hub, version: '1.0.0', timing: { pingMs: 60000, pollMs: 60000, helloAgainMs: 60000, ...timing } });
  const { port } = await mc.start({ host: '127.0.0.1', port: 0 });
  t.after(async () => {
    await mc.stop();
    hub.shutdown();
  });
  return { hub, created, mc, port };
}

test('session start: subscribe to PlayerMessage, hello and four statuses', async (t) => {
  const { port, mc } = await setup(t);
  const b = await bedrock(port);
  await waitFor(() => b.commands.length >= 5, 2000, 'hello + 4 statuses');
  assert.equal(b.frames[0].header.messagePurpose, 'subscribe');
  assert.deepEqual(b.frames[0].body, { eventName: 'PlayerMessage' });
  assert.match(b.commands[0], /^scriptevent tysc:hello \{"v":1,"b":"1\.0\.0","t":\d+,"lang":"vi","pf":\{"tw":\{"s":"idle","en":true,"ch":"mychannel"\}/);
  assert.deepEqual(b.commands.slice(1, 5).map((c) => c.slice(0, 29)), [
    'scriptevent tysc:status {"v":',
    'scriptevent tysc:status {"v":',
    'scriptevent tysc:status {"v":',
    'scriptevent tysc:status {"v":',
  ]);
  assert.equal(b.requests[0].body.origin.type, 'player');
  assert.equal(b.requests[0].body.version, 1);
  assert.equal(mc.getState().connected, true);
  b.close();
  await waitFor(() => !mc.getState().connected, 2000, 'session closed');
});

test('chat from the hub arrives as scriptevent tysc:msg with the golden payload', async (t) => {
  const { port, created, hub } = await setup(t);
  const b = await bedrock(port);
  await hub.start(['twitch']);
  await waitFor(() => b.commands.some((c) => c.startsWith('scriptevent tysc:status') && c.includes('"s":"connected"')), 2000, 'connected status');
  created[0].emit('message', { ...fx.messages[0].input, platform: 'twitch' });
  await waitFor(() => b.commands.some((c) => c.startsWith('scriptevent tysc:msg ')), 2000, 'message command');
  assert.equal(b.commands.find((c) => c.startsWith('scriptevent tysc:msg ')), 'scriptevent tysc:msg ' + fx.messages[0].payload);
});

test('in-flight accounting: never more than maxInflight unanswered commands; silent slots are freed after the timeout', async (t) => {
  const { port, hub, created } = await setup(t, { maxInflight: 3, slotTimeoutMs: 250, sweepMs: 40, deadMs: 60000 }, { rateCapacity: 1e9, ratePerSecond: 1e9 });
  const b = await bedrock(port, { auto: false });
  await hub.start(['twitch']);
  await waitFor(() => b.requests.length >= 3, 2000, 'first three commands');
  await sleep(80);
  assert.equal(b.requests.length, 3, 'no fourth command while three are unanswered');
  b.respond(b.requests[0].header.requestId);
  await waitFor(() => b.requests.length === 4, 2000, 'a freed slot lets the next command out');
  await sleep(350); // the other slots time out and are freed
  assert.ok(b.requests.length >= 6, 'timed out slots were freed: ' + b.requests.length);
  created[0].emit('message', { kind: 'chat', id: 'x', login: 'a', name: 'A', text: 'hi', platform: 'twitch' });
});

test('chat is rate limited (maxPerSecond), gifts jump the queue, the queue is bounded and the oldest chat is dropped first', async (t) => {
  const { port, hub, created, mc } = await setup(t, { maxQueue: 40, chatMaxAgeMs: 60000 }, { rateCapacity: 1e9, ratePerSecond: 1e9 });
  hub.applyConfigPatch({ minecraft: { maxPerSecond: 5 } });
  const b = await bedrock(port);
  await hub.start(['twitch', 'tiktok']);
  await waitFor(() => b.commands.length >= 5, 2000, 'handshake');
  await sleep(1100); // let the token bucket fill and the handshake queue drain
  const base = b.commands.length;
  const tw = created.find((c) => c.name === 'twitch');
  const tt = created.find((c) => c.name === 'tiktok');
  for (let i = 0; i < 100; i++) tw.emit('message', { kind: 'chat', id: 'c' + i, login: 'a', name: 'A', text: 'msg' + i });
  tt.emit('message', { kind: 'gift', id: 'g1', login: 'f', name: 'F', text: 'Rose', count: 2 });
  await sleep(500);
  const got = b.commands.slice(base).filter((c) => c.startsWith('scriptevent tysc:msg '));
  assert.ok(got.length <= 9, 'limited to ~5 per second, got ' + got.length);
  assert.ok(got.length >= 2);
  const giftIndex = got.findIndex((c) => c.includes('"k":"g"'));
  // the first five chats used the burst allowance; the gift is the very next one although ~95 chats were already waiting
  assert.ok(giftIndex >= 4 && giftIndex <= 6, 'the gift jumped the queue (index ' + giftIndex + ')');
  assert.ok(mc.stats.droppedQueue > 0, 'oldest chat dropped when the queue is full');
  const nums = got.filter((c) => c.includes('"k":"c"')).map((c) => Number(JSON.parse(c.slice('scriptevent tysc:msg '.length)).m.slice(3)));
  assert.deepEqual(nums.slice(0, 5), [0, 1, 2, 3, 4]);
  assert.ok(nums.slice(5).every((n) => n >= 50), 'after the burst only the newest chat is left: ' + nums.slice(5).join(','));
});

test('ping every pingMs', async (t) => {
  const { port } = await setup(t, { pingMs: 40 });
  const b = await bedrock(port);
  await waitFor(() => b.commands.filter((c) => c.startsWith('scriptevent tysc:ping ')).length >= 2, 2000, 'two pings');
  assert.match(b.commands.find((c) => c.includes('tysc:ping')), /^scriptevent tysc:ping \{"v":1,"t":\d+\}$/);
});

test('control polling: tokens from `scoreboard players list` are applied once, acked and answered with a notice', async (t) => {
  const { port, hub, created } = await setup(t, { pollMs: 30 });
  const b = await bedrock(port, { list: fx.scoreboard_list_outputs[1].text }); // tokens q=3 (set) and q=5 (test)
  await waitFor(() => b.commands.some((c) => c === 'scoreboard players list'), 2000, 'first poll');
  await waitFor(() => b.commands.some((c) => c.startsWith('scriptevent tysc:notice')), 2000, 'notice');
  await sleep(150); // several more polls with the same tokens
  assert.equal(hub.config.platforms.twitch.channel, 'mychannel');
  assert.equal(b.commands.filter((c) => c === 'scriptevent tysc:ack {"v":1,"q":3}').length, 1, 'acked once');
  assert.equal(b.commands.filter((c) => c === 'scriptevent tysc:ack {"v":1,"q":5}').length, 1);
  assert.equal(b.commands.filter((c) => c.startsWith('scriptevent tysc:notice')).length, 2, 'each token applied exactly once');
  assert.ok(b.commands.some((c) => c === 'scriptevent tysc:notice {"v":1,"c":"ctl_ok","a":["set","tw"]}'));
  assert.ok(b.commands.some((c) => c === 'scriptevent tysc:notice {"v":1,"c":"ctl_ok","a":["test"]}'));
  assert.ok(b.commands.some((c) => c.startsWith('scriptevent tysc:msg ') && c.includes('Xin ch')), 'the test message went to the game');
  void created;
});

test('control token that starts platforms and a hello request', async (t) => {
  const { port, created } = await setup(t, { pollMs: 30 });
  const startTok = fx.control_tokens[1].token; // start tw + yt (yt is disabled in this config)
  const b = await bedrock(port, { list: 'Showing 1 tracked players:\n' + startTok });
  await waitFor(() => created.some((c) => c.name === 'twitch'), 2000, 'twitch connector created by the control token');
  await waitFor(() => b.commands.some((c) => c.startsWith('scriptevent tysc:notice')), 2000, 'notice');
  assert.ok(b.commands.some((c) => c === 'scriptevent tysc:ack {"v":1,"q":4}'));
});

test('in-game !tysc commands: status, start, test, bad command; messages from External are ignored', async (t) => {
  const { port, created } = await setup(t, { commandGapMs: 0 });
  const b = await bedrock(port);
  await waitFor(() => b.commands.length >= 5, 2000, 'handshake');
  b.chat('Steve', 'hello everyone');
  b.chat('External', '!tysc start');
  await sleep(60);
  assert.equal(created.length, 0);
  b.chat('Steve', '!tysc start twitch');
  await waitFor(() => created.length === 1, 2000, 'twitch started from the game chat');
  await waitFor(() => b.commands.some((c) => c.startsWith('tellraw @a ') && c.includes('Twitch')), 2000, 'tellraw reply');
  assert.ok(b.commands.some((c) => c === 'scriptevent tysc:notice {"v":1,"c":"ctl_ok","a":["start","tw"]}'));
  b.chat('Steve', '!tysc status');
  await waitFor(() => b.commands.filter((c) => c.startsWith('tellraw @a ')).length >= 3, 2000, 'status lines');
  b.chat('Steve', '!tysc test Xin chào');
  await waitFor(() => b.commands.some((c) => c.startsWith('scriptevent tysc:msg ') && c.includes('Xin chào')), 2000, 'test message');
  b.chat('Steve', '!tysc dance');
  await waitFor(() => b.commands.some((c) => c.includes('"c":"bad_command"')), 2000, 'bad_command notice');
  const tell = b.commands.find((c) => c.startsWith('tellraw @a '));
  const json = JSON.parse(tell.slice('tellraw @a '.length));
  assert.ok(json.rawtext[0].text.startsWith('§8[§bTYSC§8]§r '));
});

test('a silent Minecraft is dropped after deadMs; stop() leaves no handles', async (t) => {
  const before = handles();
  const { hub, mc, port } = await setup(t, { deadMs: 120, pingMs: 30 });
  const b = await bedrock(port, { auto: false });
  await waitFor(() => !mc.getState().connected, 3000, 'dead session removed');
  assert.ok(b.requests.length >= 1);
  b.close();
  await mc.stop();
  hub.shutdown();
  await expectNoLeaks(before, assert);
});

test('start() reports a busy port', async (t) => {
  const { hub } = makeHub();
  const a = new MinecraftServer({ hub });
  const { port } = await a.start({ host: '127.0.0.1', port: 0 });
  const b = new MinecraftServer({ hub });
  await assert.rejects(() => b.start({ host: '127.0.0.1', port }), (e) => e.code === 'EADDRINUSE');
  await a.stop();
  await b.stop();
  hub.shutdown();
});
