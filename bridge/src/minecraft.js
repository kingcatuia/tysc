// WebSocket server for the Minecraft Bedrock `/connect ws://<ip>:<port>` command.
//
//   Bedrock (client)  <---- commandRequest `scriptevent tysc:<id> <json>` ----  Bridge (server)
//                     ----- commandResponse / PlayerMessage events ---->
//
// Per session: send queue (<= 200 items, chat dropped first), in-flight accounting (<= 40 unanswered commands, the game allows 100),
// a rate limiter for chat (maxPerSecond), a ping every 10 s, optional control polling (`scoreboard players list`) and in-game `!tysc` commands.
// Frame shapes follow the public Bedrock WebSocket protocol (header.messagePurpose / body.commandLine / event PlayerMessage).
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { t } from './i18n.js';
import {
  PLATFORMS, PLATFORM_LABEL, buildScripteventCommand, encodeAck, encodeHello, encodeNotice, encodePing, encodeStatus,
  extractControlTokens, parseChatCommand,
} from './protocol.js';

const OPEN = 1;
const MAX_BUFFERED = 256 * 1024;

export const DEFAULT_TIMING = {
  pingMs: 10000,
  pollMs: 2000,
  pollSlowMs: 8000,
  pollSlowAfter: 30,
  slotTimeoutMs: 10000,
  sweepMs: 1000,
  maxQueue: 200,
  maxInflight: 40,
  chatMaxAgeMs: 15000,
  deadMs: 45000,
  helloAgainMs: 5000,
  commandGapMs: 500,
};

/** All string leaves of a JSON value joined with newlines (the exact layout of a command response is irrelevant). @param {any} v */
export function collectStrings(v, out = /** @type {string[]} */ ([]), depth = 0) {
  if (typeof v === 'string') out.push(v);
  else if (depth < 4 && v && typeof v === 'object') for (const x of Object.values(v)) collectStrings(x, out, depth + 1);
  return out;
}

class Session {
  /** @param {MinecraftServer} server @param {import('ws').WebSocket} ws @param {string} remote */
  constructor(server, ws, remote) {
    this.server = server;
    this.ws = ws;
    this.remote = remote;
    this.id = ++server.seq;
    this.since = server.now();
    this.lastFrame = this.since;
    /** @type {Array<{command:string, kind:string, at:number}>} */
    this.qCtl = [];
    this.qEvt = [];
    this.qChat = [];
    /** @type {Map<string, {at:number, kind:string}>} */
    this.inflight = new Map();
    this.tokens = server.cfg().minecraft.maxPerSecond;
    this.lastRefill = this.since;
    /** @type {Set<ReturnType<typeof setTimeout> | ReturnType<typeof setInterval>>} */
    this.timers = new Set();
    this.closed = false;
    this.emptyPolls = 0;
    this.pollQueued = false;
    this.pollInflight = false;
    /** @type {Set<string>} */
    this.seen = new Set();
    /** @type {Map<number, number>} */
    this.ackedAt = new Map();
    this.pumpTimer = null;
    this.lastCommandAt = 0;
    ws.on('message', (data) => {
      try {
        this.onMessage(data);
      } catch (e) {
        server.logger.debug('mc', 'frame error: ' + (e instanceof Error ? e.message : e));
      }
    });
    ws.on('close', () => this.close('closed'));
    ws.on('error', () => {});
  }

  get queued() {
    return this.qCtl.length + this.qEvt.length + this.qChat.length;
  }

  open() {
    this.rawSend({ messagePurpose: 'subscribe' }, { eventName: 'PlayerMessage' });
    this.sendHello();
    this.every(() => this.enqueueScript('tysc:ping', encodePing(this.server.now())), this.server.timing.pingMs);
    this.every(() => this.sweep(), this.server.timing.sweepMs);
    this.after(() => this.sendHello(), this.server.timing.helloAgainMs);
    this.schedulePoll();
  }

  /** @param {() => void} fn @param {number} ms */
  every(fn, ms) {
    const h = setInterval(() => {
      try {
        fn();
      } catch (e) {
        this.server.logger.debug('mc', 'timer: ' + (e instanceof Error ? e.message : e));
      }
    }, ms);
    this.timers.add(h);
  }

  /** @param {() => void} fn @param {number} ms */
  after(fn, ms) {
    const h = setTimeout(() => {
      this.timers.delete(h);
      if (this.closed) return;
      try {
        fn();
      } catch (e) {
        this.server.logger.debug('mc', 'timer: ' + (e instanceof Error ? e.message : e));
      }
    }, ms);
    this.timers.add(h);
    return h;
  }

  /** @param {number} [extra] */
  close(reason = 'closed') {
    if (this.closed) return;
    this.closed = true;
    for (const h of this.timers) {
      clearTimeout(h);
      clearInterval(h);
    }
    this.timers.clear();
    this.pumpTimer = null;
    try {
      this.ws.terminate();
    } catch {
      /* ignore */
    }
    this.server.onSessionClosed(this, reason);
  }

  /** @param {Record<string, unknown>} headerExtra @param {unknown} body */
  rawSend(headerExtra, body) {
    if (this.ws.readyState !== OPEN) return null;
    const requestId = randomUUID();
    this.ws.send(JSON.stringify({ header: { version: 1, requestId, messageType: 'commandRequest', ...headerExtra }, body }));
    return requestId;
  }

  // ---------------------------------------------------------------------------------------- queueing
  /** @param {string} id @param {string} payload */
  enqueueScript(id, payload) {
    this.push(this.qCtl, { command: buildScripteventCommand(id, payload), kind: 'script', at: this.server.now() });
  }

  /** @param {string} payload @param {string} kind c | g | f */
  enqueueMessage(payload, kind) {
    this.push(kind === 'c' ? this.qChat : this.qEvt, { command: buildScripteventCommand('tysc:msg', payload), kind: 'script', at: this.server.now() });
  }

  /** In-game chat line in the Bridge language. @param {string} text */
  tell(text) {
    const line = '§8[§bTYSC§8]§r ' + text.replace(/@/g, '').replace(/["\\]/g, ' ').slice(0, 200);
    this.push(this.qCtl, { command: `tellraw @a {"rawtext":[{"text":"${line}"}]}`, kind: 'tell', at: this.server.now() });
  }

  /** @param {Array<{command:string, kind:string, at:number}>} q @param {{command:string, kind:string, at:number}} item */
  push(q, item) {
    if (this.closed) return;
    const max = this.server.timing.maxQueue;
    while (this.queued >= max) {
      const victim = this.qChat.shift() ?? this.qEvt.shift() ?? this.qCtl.shift();
      if (!victim) break;
      this.server.stats.droppedQueue++;
    }
    q.push(item);
    this.pump();
  }

  refill(now = this.server.now()) {
    const rate = this.server.cfg().minecraft.maxPerSecond;
    this.tokens = Math.min(rate, this.tokens + ((now - this.lastRefill) / 1000) * rate);
    this.lastRefill = now;
  }

  pump() {
    if (this.closed || this.ws.readyState !== OPEN) return;
    const now = this.server.now();
    this.refill(now);
    const T = this.server.timing;
    while (this.inflight.size < T.maxInflight && this.ws.bufferedAmount < MAX_BUFFERED) {
      let item = this.qCtl.shift();
      if (!item) {
        const q = this.qEvt.length ? this.qEvt : this.qChat;
        if (q.length === 0) break;
        if (q === this.qChat && now - q[0].at > T.chatMaxAgeMs) {
          q.shift();
          this.server.stats.droppedStale++;
          continue;
        }
        if (this.tokens < 1) {
          this.schedulePump();
          break;
        }
        this.tokens -= 1;
        item = /** @type {NonNullable<typeof item>} */ (q.shift());
      }
      this.sendItem(item, now);
    }
  }

  schedulePump() {
    if (this.pumpTimer || this.closed) return;
    const rate = this.server.cfg().minecraft.maxPerSecond;
    const wait = Math.max(5, Math.ceil(((1 - this.tokens) * 1000) / rate));
    this.pumpTimer = this.after(() => {
      this.pumpTimer = null;
      this.pump();
    }, wait);
  }

  /** @param {{command:string, kind:string}} item @param {number} now */
  sendItem(item, now) {
    if (item.kind === 'poll') {
      this.pollQueued = false;
      this.pollInflight = true;
    }
    const id = this.rawSend({ messagePurpose: 'commandRequest' }, { version: 1, commandLine: item.command, origin: { type: 'player' } });
    if (id) {
      this.inflight.set(id, { at: now, kind: item.kind });
      this.server.stats.sent++;
    }
  }

  /** Frees slots whose response never came and drops dead connections. */
  sweep() {
    const now = this.server.now();
    for (const [id, f] of this.inflight) {
      if (now - f.at > this.server.timing.slotTimeoutMs) {
        this.inflight.delete(id);
        if (f.kind === 'poll') this.pollInflight = false;
      }
    }
    if (now - this.lastFrame > this.server.timing.deadMs) {
      this.close('timeout');
      return;
    }
    this.pump();
  }

  // ---------------------------------------------------------------------------------------- incoming
  /** @param {import('ws').RawData} data */
  onMessage(data) {
    this.lastFrame = this.server.now();
    const frame = JSON.parse(String(data));
    const header = frame?.header ?? {};
    const body = frame?.body ?? {};
    switch (header.messagePurpose) {
      case 'commandResponse':
        this.onCommandResponse(header, body);
        break;
      case 'event':
        if ((header.eventName ?? body.eventName) === 'PlayerMessage') void this.onPlayerMessage(body);
        break;
      case 'error':
        this.server.logger.debug('mc', 'error frame: ' + String(body.statusMessage ?? ''));
        break;
      default:
        break;
    }
  }

  /** @param {any} header @param {any} body */
  onCommandResponse(header, body) {
    const slot = this.inflight.get(header.requestId);
    this.inflight.delete(header.requestId);
    if (slot?.kind === 'poll') {
      this.pollInflight = false;
      this.onPollResponse(body);
    } else if (typeof body.statusCode === 'number' && body.statusCode !== 0) {
      this.server.noteCommandError(String(body.statusMessage ?? body.statusCode));
    }
    this.pump();
  }

  schedulePoll() {
    const T = this.server.timing;
    const delay = this.emptyPolls >= T.pollSlowAfter ? T.pollSlowMs : T.pollMs;
    this.after(() => {
      if (this.server.cfg().minecraft.controlPoll && !this.pollQueued && !this.pollInflight) {
        this.pollQueued = true;
        this.push(this.qCtl, { command: 'scoreboard players list', kind: 'poll', at: this.server.now() });
      }
      this.schedulePoll();
    }, delay);
  }

  /** @param {any} body */
  onPollResponse(body) {
    const tokens = extractControlTokens(collectStrings(body).join('\n'));
    if (tokens.length === 0) {
      this.emptyPolls++;
      return;
    }
    this.emptyPolls = 0;
    const now = this.server.now();
    for (const tok of tokens) {
      if (!this.seen.has(tok.token)) {
        this.seen.add(tok.token);
        if (this.seen.size > 256) this.seen.delete(/** @type {string} */ (this.seen.values().next().value));
        this.server.markControlSeen();
        this.ack(tok.q, now);
        void this.runControl(tok.control);
      } else if (now - (this.ackedAt.get(tok.q) ?? 0) > 5000) {
        this.ack(tok.q, now); // the add-on still lists it: the first ack may have been lost
      }
    }
  }

  /** @param {number} q @param {number} now */
  ack(q, now) {
    this.ackedAt.set(q, now);
    if (this.ackedAt.size > 64) this.ackedAt.delete(/** @type {number} */ (this.ackedAt.keys().next().value));
    this.enqueueScript('tysc:ack', encodeAck(q));
  }

  /** @param {any} control */
  async runControl(control) {
    const res = await this.server.hub.applyControl(control).catch((/** @type {unknown} */ e) => {
      this.server.logger.warn('mc', 'control: ' + (e instanceof Error ? e.message : e));
      return { ok: false, args: [String(control.a)], resend: false };
    });
    this.enqueueScript('tysc:notice', encodeNotice(res.ok ? 'ctl_ok' : 'ctl_err', res.args));
    if (res.resend) this.sendHello();
  }

  sendHello() {
    const hub = this.server.hub;
    this.enqueueScript('tysc:hello', encodeHello({ bridgeVersion: this.server.version, now: this.server.now(), lang: hub.lang, platforms: hub.helloPlatforms() }));
    for (const p of PLATFORMS) this.enqueueScript('tysc:status', encodeStatus(hub.statusOf(p)));
  }

  /** @param {any} body {message, sender, type} */
  async onPlayerMessage(body) {
    if (!body || typeof body.message !== 'string' || body.sender === 'External') return;
    let message = body.message;
    if (body.type === 'say' || body.type === 'tell') message = message.replace(/^\[[^\]]{1,40}\]\s*/, '');
    else if (body.type !== 'chat') return;
    const cmd = parseChatCommand(message);
    if (!cmd) return;
    const now = this.server.now();
    if (now - this.lastCommandAt < this.server.timing.commandGapMs) return;
    this.lastCommandAt = now;
    const lang = this.server.hub.lang;
    if (!cmd.ok) {
      this.enqueueScript('tysc:notice', encodeNotice('bad_command', cmd.args));
      this.tell(t(lang, 'reply.bad'));
      return;
    }
    const c = cmd.control;
    const res = await this.server.hub.applyControl(c).catch(() => ({ ok: false, args: [String(c.a)], resend: false }));
    this.enqueueScript('tysc:notice', encodeNotice(res.ok ? 'ctl_ok' : 'ctl_err', res.args));
    if (res.resend) this.sendHello();
    this.reply(c, res);
  }

  /** @param {any} c control @param {{ok:boolean, args:string[]}} res */
  reply(c, res) {
    const hub = this.server.hub;
    const lang = hub.lang;
    const label = (/** @type {string} */ p) => PLATFORM_LABEL[/** @type {'twitch'} */ (p)] ?? p;
    const names = (/** @type {string[]} */ list) => list.map((n) => label(n)).join(', ') || '-';
    switch (c.a) {
      case 'hello':
        this.tell(t(lang, 'reply.hello', this.server.version));
        for (const p of PLATFORMS) {
          const s = hub.status[p];
          if (s.state === 'disabled') continue;
          const detail = s.code ? t(lang, 'code.' + s.code) : s.label;
          this.tell(t(lang, 'reply.status', label(p), t(lang, 'state.' + s.state), detail));
        }
        break;
      case 'start':
        this.tell(res.ok ? t(lang, 'reply.started', names(c.platforms ?? PLATFORMS.filter((p) => hub.isRunning(p)))) : t(lang, 'reply.nothing'));
        break;
      case 'stop':
        this.tell(t(lang, 'reply.stopped', names(c.platforms ?? PLATFORMS)));
        break;
      case 'test':
        this.tell(t(lang, 'reply.test'));
        break;
      case 'set': {
        const cfg = /** @type {any} */ (hub.config.platforms)[c.platform];
        if (typeof c.channel === 'string') this.tell(t(lang, 'reply.set', label(c.platform), cfg.channel || '-'));
        if (typeof c.enabled === 'boolean') this.tell(t(lang, 'reply.enabled', label(c.platform), c.enabled ? 'on' : 'off'));
        break;
      }
      default:
        break;
    }
  }
}

export class MinecraftServer extends EventEmitter {
  /**
   * @param {{hub: import('./hub.js').Hub, logger?: any, version?: string, now?: () => number, timing?: Partial<typeof DEFAULT_TIMING>, getConfig?: () => import('./config.js').Config}} opts
   */
  constructor(opts) {
    super();
    this.hub = opts.hub;
    this.logger = opts.logger ?? { error() {}, warn() {}, info() {}, debug() {} };
    this.version = opts.version ?? '1.0.0';
    this.now = opts.now ?? Date.now;
    this.timing = { ...DEFAULT_TIMING, ...(opts.timing ?? {}) };
    this.cfg = opts.getConfig ?? (() => this.hub.config);
    /** @type {Set<Session>} */
    this.sessions = new Set();
    this.seq = 0;
    /** @type {WebSocketServer | null} */
    this.wss = null;
    this.listening = false;
    this.host = '';
    this.port = 0;
    this.controlSeen = false;
    this.lastError = '';
    this.lastErrorAt = 0;
    this.stats = { sent: 0, droppedQueue: 0, droppedStale: 0, noSession: 0, commandErrors: 0 };
    this.onHubMessage = (/** @type {{payload:string, kind:string}} */ m) => this.broadcastMessage(m.payload, m.kind);
    this.onHubStatus = (/** @type {any} */ s) => this.broadcastStatus(s);
    this.onHubConfig = () => this.sendHelloAll();
    this.hub.on('message', this.onHubMessage);
    this.hub.on('status', this.onHubStatus);
    this.hub.on('config', this.onHubConfig);
  }

  /**
   * @param {{host?: string, port?: number}} [where]
   * @returns {Promise<{host: string, port: number}>}
   */
  start(where = {}) {
    const mc = this.cfg().minecraft;
    const host = where.host ?? mc.host;
    const port = where.port ?? mc.port;
    return new Promise((resolve, reject) => {
      const wss = new WebSocketServer({ host, port, maxPayload: 1 << 20, perMessageDeflate: false });
      const onError = (/** @type {Error} */ err) => reject(err);
      wss.once('error', onError);
      wss.once('listening', () => {
        wss.off('error', onError);
        wss.on('error', (e) => this.logger.warn('mc', e.message));
        this.wss = wss;
        this.listening = true;
        this.host = host;
        this.port = /** @type {import('node:net').AddressInfo} */ (wss.address()).port;
        resolve({ host, port: this.port });
      });
      wss.on('connection', (ws, req) => {
        const remote = String(req.socket.remoteAddress ?? '?').replace(/^::ffff:/, '');
        const s = new Session(this, ws, remote);
        this.sessions.add(s);
        this.logger.info('mc', t(this.cfg().lang, 'mc.open', remote));
        s.open();
        this.emit('change');
      });
    });
  }

  /** @returns {Promise<void>} */
  stop() {
    this.hub.off('message', this.onHubMessage);
    this.hub.off('status', this.onHubStatus);
    this.hub.off('config', this.onHubConfig);
    for (const s of [...this.sessions]) {
      try {
        s.enqueueScript('tysc:notice', encodeNotice('bridge_stopping'));
        s.pump();
      } catch {
        /* ignore */
      }
      s.close('stopping');
    }
    const wss = this.wss;
    this.wss = null;
    this.listening = false;
    if (!wss) return Promise.resolve();
    for (const c of wss.clients) c.terminate();
    return new Promise((resolve) => wss.close(() => resolve()));
  }

  /** @param {Session} s @param {string} reason */
  onSessionClosed(s, reason) {
    if (!this.sessions.delete(s)) return;
    this.logger.info('mc', t(this.cfg().lang, 'mc.close', reason));
    this.emit('change');
  }

  markControlSeen() {
    if (this.controlSeen) return;
    this.controlSeen = true;
    this.logger.info('mc', t(this.cfg().lang, 'mc.control_ok'));
    this.emit('change');
  }

  /** @param {string} text */
  noteCommandError(text) {
    this.stats.commandErrors++;
    const now = this.now();
    this.lastError = text.slice(0, 200);
    if (now - this.lastErrorAt > 30000) {
      this.lastErrorAt = now;
      this.logger.warn('mc', t(this.cfg().lang, 'mc.cmd_error', this.lastError));
      this.logger.warn('mc', t(this.cfg().lang, 'mc.cmd_hint'));
    }
    this.emit('change');
  }

  /** @param {string} payload @param {string} kind c | g | f */
  broadcastMessage(payload, kind) {
    if (this.sessions.size === 0) {
      this.stats.noSession++;
      return;
    }
    for (const s of this.sessions) s.enqueueMessage(payload, kind);
  }

  /** @param {{platform:string, state:string, code?:string, detail?:string, label?:string}} status */
  broadcastStatus(status) {
    const payload = encodeStatus(status);
    for (const s of this.sessions) s.enqueueScript('tysc:status', payload);
  }

  sendHelloAll() {
    for (const s of this.sessions) s.sendHello();
  }

  getState() {
    return {
      listening: this.listening,
      host: this.host,
      port: this.port,
      connected: this.sessions.size > 0,
      controlSeen: this.controlSeen,
      lastError: this.lastError,
      stats: { ...this.stats },
      sessions: [...this.sessions].map((s) => ({
        id: s.id, remote: s.remote, since: s.since, lastFrame: s.lastFrame, inflight: s.inflight.size, queued: s.queued,
      })),
    };
  }
}
