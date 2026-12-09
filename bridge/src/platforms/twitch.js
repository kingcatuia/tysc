// Twitch chat over the official anonymous IRC interface (read only, no login): irc.chat.twitch.tv:6697 (TLS).
// Port of the connector of the original mod (verified from the decompiled 2.1.1 sources): CAP REQ tags/commands/membership,
// PASS oauth:anonymous, NICK justinfan<number>, JOIN #channel, PING/PONG, PRIVMSG + ROOMSTATE, reconnect with back-off, stale watchdog.
import net from 'node:net';
import tls from 'node:tls';
import { PlatformClient } from './base.js';
import { twitchEmoteUrl } from '../emotes.js';

const SOH = String.fromCharCode(1);

/** IRCv3 tag value unescaping. @param {string} v */
export function unescapeTag(v) {
  let out = '';
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if (c !== '\\') {
      out += c;
      continue;
    }
    const n = v[++i];
    if (n === undefined) break; // trailing backslash is dropped
    out += n === ':' ? ';' : n === 's' ? ' ' : n === 'r' ? '\r' : n === 'n' ? '\n' : n;
  }
  return out;
}

/**
 * @param {string} line one IRC line without the line break
 * @returns {{tags: Record<string,string>, prefix: string, command: string, params: string[], trailing: string | null} | null}
 */
export function parseIrcLine(line) {
  let rest = line;
  /** @type {Record<string,string>} */
  const tags = {};
  if (rest.startsWith('@')) {
    const sp = rest.indexOf(' ');
    if (sp < 0) return null;
    for (const part of rest.slice(1, sp).split(';')) {
      const eq = part.indexOf('=');
      if (eq < 0) tags[part] = '';
      else tags[part.slice(0, eq)] = unescapeTag(part.slice(eq + 1));
    }
    rest = rest.slice(sp + 1).trimStart();
  }
  let prefix = '';
  if (rest.startsWith(':')) {
    const sp = rest.indexOf(' ');
    if (sp < 0) return null;
    prefix = rest.slice(1, sp);
    rest = rest.slice(sp + 1).trimStart();
  }
  /** @type {string | null} */
  let trailing = null;
  const ti = rest.indexOf(' :');
  if (ti >= 0) {
    trailing = rest.slice(ti + 2);
    rest = rest.slice(0, ti);
  }
  const params = rest.split(' ').filter(Boolean);
  const command = params.shift();
  if (!command) return null;
  if (trailing !== null) params.push(trailing);
  return { tags, prefix, command: command.toUpperCase(), params, trailing };
}

/**
 * Parses the `emotes` tag ("25:0-4,12-16/1902:6-10"). Twitch counts CODE POINTS; the result is in UTF-16 units.
 * @param {string | undefined} tag
 * @param {string} text
 * @returns {Array<{id: string, start: number, end: number}>}
 */
export function parseEmotesTag(tag, text) {
  if (!tag) return [];
  const cps = Array.from(text);
  /** @type {number[]} */
  const off = [];
  let acc = 0;
  for (const c of cps) {
    off.push(acc);
    acc += c.length;
  }
  off.push(acc);
  /** @type {Array<{id: string, start: number, end: number}>} */
  const out = [];
  for (const group of tag.split('/')) {
    const colon = group.indexOf(':');
    if (colon <= 0) continue;
    const id = group.slice(0, colon);
    for (const r of group.slice(colon + 1).split(',')) {
      const m = /^(\d+)-(\d+)$/.exec(r);
      if (!m) continue;
      const s = Number(m[1]);
      const e = Number(m[2]);
      if (e < s || e >= cps.length) continue;
      out.push({ id, start: off[s], end: off[e + 1] - 1 });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** @param {string} text @param {Array<{start:number,end:number}>} ranges */
function plausible(text, ranges) {
  return ranges.every((r) => r.start >= 0 && r.end < text.length && !/\s/.test(text.slice(r.start, r.end + 1)));
}

export class TwitchClient extends PlatformClient {
  /**
   * @param {{channel: string, host?: string, port?: number, tls?: boolean, staleMs?: number, staleCheckMs?: number, backoff?: number[], connectTimeoutMs?: number}} options
   * @param {ConstructorParameters<typeof PlatformClient>[2]} [deps]
   */
  constructor(options, deps) {
    super('twitch', options, deps);
    this.channel = String(options.channel ?? '').replace(/^#/, '').toLowerCase();
    this.socket = null;
    this.joined = false;
    this.fatal = false;
    this.lastData = 0;
    this.lastError = '';
    this.roomId = '';
  }

  async run() {
    this.label = this.channel;
    if (!/^[a-z0-9_]{1,25}$/.test(this.channel)) {
      this.fail('bad_config', 'invalid channel name');
      return;
    }
    this.fatal = false;
    this.deps.emotes?.ensureGlobal?.();
    this.connect();
    this.scheduleStaleCheck();
  }

  onStop() {
    this.socket = null;
    this.joined = false;
    this.roomId = '';
  }

  scheduleStaleCheck() {
    this.later(() => {
      const limit = this.options.staleMs ?? 6 * 60 * 1000;
      if (this.socket && this.lastData && this.now() - this.lastData > limit) {
        this.logger.debug('twitch', 'no data for too long, reconnecting');
        this.socket.destroy();
      }
      this.scheduleStaleCheck();
    }, this.options.staleCheckMs ?? 30000);
  }

  connect() {
    if (this.stopped || this.fatal) return;
    this.setStatus('connecting', { label: this.channel });
    const host = this.options.host ?? 'irc.chat.twitch.tv';
    const port = this.options.port ?? 6697;
    const useTls = this.options.tls !== false;
    const sock = useTls ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
    this.track(sock);
    this.socket = sock;
    this.joined = false;
    this.lastData = this.now();
    this.lastError = '';
    sock.setEncoding('utf8');
    sock.setNoDelay(true);
    let buf = '';
    const connectTimer = this.later(() => {
      if (this.socket === sock && !this.joined) {
        this.lastError = 'connect timeout';
        sock.destroy();
      }
    }, this.options.connectTimeoutMs ?? 15000);
    sock.once(useTls ? 'secureConnect' : 'connect', () => {
      const nick = 'justinfan' + (10000 + Math.floor(Math.random() * 89999));
      this.send('CAP REQ :twitch.tv/tags twitch.tv/commands twitch.tv/membership');
      this.send('PASS oauth:anonymous');
      this.send('NICK ' + nick);
      this.send('JOIN #' + this.channel);
    });
    sock.on('data', (chunk) => {
      if (this.socket !== sock) return;
      this.lastData = this.now();
      buf += chunk;
      if (buf.length > 1 << 20) buf = '';
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        if (line) {
          try {
            this.handleLine(line);
          } catch (e) {
            this.logger.debug('twitch', 'bad line: ' + (e instanceof Error ? e.message : e));
          }
        }
      }
    });
    sock.on('error', (e) => {
      this.lastError = e.message;
    });
    sock.on('close', () => {
      this.cancel(connectTimer);
      this.sockets.delete(sock);
      if (this.socket !== sock) return;
      this.socket = null;
      this.onDisconnected();
    });
  }

  onDisconnected() {
    if (this.stopped || this.fatal) return;
    const was = this.joined;
    this.joined = false;
    this.setStatus('error', { code: 'network', detail: this.lastError || (was ? 'connection lost' : 'cannot connect') });
    this.later(() => this.connect(), this.nextDelay());
  }

  /** @param {string} line */
  send(line) {
    if (this.socket && !this.socket.destroyed) this.socket.write(line + '\r\n');
  }

  markJoined() {
    if (this.joined) return;
    this.joined = true;
    this.attempt = 0;
    this.setStatus('connected', { label: this.channel });
  }

  /** @param {string} line */
  handleLine(line) {
    const msg = parseIrcLine(line);
    if (!msg) return;
    switch (msg.command) {
      case 'PING':
        this.send('PONG :' + (msg.params[0] ?? 'tmi.twitch.tv'));
        break;
      case '366':
      case 'JOIN':
        this.markJoined();
        break;
      case 'ROOMSTATE':
        this.markJoined();
        this.learnRoom(msg.tags['room-id']);
        break;
      case 'RECONNECT':
        this.socket?.destroy();
        this.attempt = 0;
        break;
      case 'NOTICE':
        if (msg.tags['msg-id'] === 'msg_channel_suspended') {
          this.fatal = true;
          this.fail('user_not_found', 'channel suspended');
          this.socket?.destroy();
        }
        break;
      case 'PRIVMSG':
        this.handlePrivmsg(msg);
        break;
      default:
        break;
    }
  }

  /** @param {string | undefined} id */
  learnRoom(id) {
    if (!id || id === this.roomId) return;
    this.roomId = id;
    this.deps.emotes?.ensureChannel?.(id);
  }

  /** @param {NonNullable<ReturnType<typeof parseIrcLine>>} msg */
  handlePrivmsg(msg) {
    const target = (msg.params[0] ?? '').replace(/^#/, '').toLowerCase();
    if (target !== this.channel) return;
    this.markJoined();
    const tags = msg.tags;
    this.learnRoom(tags['room-id']);
    const login = msg.prefix.split('!')[0].toLowerCase();
    let text = msg.params[1] ?? '';
    let action = false;
    if (text.startsWith(SOH + 'ACTION ')) {
      action = true;
      text = text.slice(8);
      if (text.endsWith(SOH)) text = text.slice(0, -1);
    }
    let found = parseEmotesTag(tags.emotes, text);
    if (action && tags.emotes && (found.length === 0 || !plausible(text, found))) {
      // positions of /me messages may count the "ACTION " wrapper: try that before giving up
      const alt = parseEmotesTag(tags.emotes, SOH + 'ACTION ' + text).map((r) => ({ ...r, start: r.start - 8, end: r.end - 8 }));
      if (alt.length && plausible(text, alt)) found = alt;
    }
    if (!plausible(text, found)) found = [];
    /** @type {Record<string,string>} */
    const emoteUrls = {};
    /** @type {Array<{start:number,end:number}>} */
    const emotes = [];
    for (const r of found) {
      emotes.push({ start: r.start, end: r.end });
      emoteUrls[text.slice(r.start, r.end + 1)] = twitchEmoteUrl(r.id);
    }
    const seven = this.deps.emotes?.annotate?.(text, emotes.map((r) => /** @type {[number,number]} */ ([r.start, r.end])), this.roomId);
    if (seven) {
      for (const [s, e] of seven.ranges) emotes.push({ start: s, end: e });
      Object.assign(emoteUrls, seven.urls);
      emotes.sort((a, b) => a.start - b.start);
    }
    /** @type {Map<string,string>} */
    const badges = new Map();
    for (const b of (tags.badges ?? '').split(',')) {
      const [n, v] = b.split('/');
      if (n) badges.set(n, v ?? '');
    }
    const ts = Number(tags['tmi-sent-ts']);
    this.emitMessage({
      kind: 'chat',
      id: tags.id ?? '',
      login,
      name: tags['display-name'] || login,
      text,
      color: tags.color || null,
      roles: {
        broadcaster: badges.has('broadcaster') || login === this.channel,
        moderator: badges.has('moderator') || tags.mod === '1',
        vip: badges.has('vip'),
        subscriber: badges.has('subscriber') || badges.has('founder') || tags.subscriber === '1',
      },
      emotes,
      emoteUrls,
      action,
      ts: Number.isFinite(ts) && ts > 0 ? ts : this.now(),
    });
  }
}
