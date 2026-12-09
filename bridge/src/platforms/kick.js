// Kick chat connector.
//
// Unofficial: the chatroom id comes from Kick's public web API and the messages from the Pusher channel that Kick's own web chat
// listens to. Kick protects its API with Cloudflare, so the lookup can be refused ("blocked"); the dashboard then offers the
// "chatroom id" box, which skips the lookup completely (the id can be copied from the browser's network tab).
// Port of the connector of the Java mod "Take Your Stream Chat" (ijustseen). Bedrock port: King Cat Uia. MIT, see NOTICE.
import WebSocket from 'ws';
import { kickEmoteUrl } from '../emotes.js';
import { DEFAULT_UA, HttpClient } from '../http.js';
import { ChatError, classifyError, PlatformClient } from './base.js';

export const KICK_SITE = 'https://kick.com';
export const PUSHER_URL = 'wss://ws-us2.pusher.com/app/32cbd69e4b950bf97679?protocol=7&client=js&version=8.4.0&flash=false';
export const MAX_EMOTE_RANGES = 8;

const SLUG = /^[a-z0-9-]{1,50}$/;
const EMOTE_TOKEN = /\[emote:(\d+):([^\]]+)\]/g;

/** Slug of a channel as Kick writes it in URLs: lower case, "_" becomes "-". @param {unknown} raw */
export function kickSlug(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/^(?:https?:\/\/)?(?:www\.)?kick\.com\//i, '')
    .split(/[/?#]/)[0]
    .toLowerCase()
    .replace(/_/g, '-');
}

/**
 * "hello [emote:37226:KEKW] world" -> text "hello KEKW world" with the range of KEKW (inclusive UTF-16 indexes).
 * @param {string} content
 * @returns {{text: string, emotes: Array<{start: number, end: number}>, urls: Record<string, string>}}
 */
export function parseKickContent(content) {
  let text = '';
  let last = 0;
  /** @type {Array<{start: number, end: number}>} */
  const emotes = [];
  /** @type {Record<string, string>} */
  const urls = {};
  EMOTE_TOKEN.lastIndex = 0;
  for (let m = EMOTE_TOKEN.exec(content); m; m = EMOTE_TOKEN.exec(content)) {
    text += content.slice(last, m.index);
    const name = m[2].trim() || 'emote';
    const start = text.length;
    text += name;
    if (emotes.length < MAX_EMOTE_RANGES) {
      emotes.push({ start, end: text.length - 1 });
      urls[name] = kickEmoteUrl(m[1]);
    }
    last = m.index + m[0].length;
  }
  text += content.slice(last);
  return { text, emotes, urls };
}

/** @param {any} identity sender.identity */
export function rolesFromIdentity(identity) {
  const roles = { broadcaster: false, moderator: false, vip: false, subscriber: false };
  const badges = Array.isArray(identity?.badges) ? identity.badges : [];
  for (const b of badges) {
    const type = typeof b?.type === 'string' ? b.type.toLowerCase() : '';
    if (type === 'subscriber' || type === 'og' || type === 'founder') roles.subscriber = true;
    else if (type === 'vip') roles.vip = true;
    else if (type === 'moderator') roles.moderator = true;
    else if (type === 'broadcaster' || type === 'host') roles.broadcaster = true;
  }
  return roles;
}

/**
 * Pusher frame -> Bridge chat event (null for everything that is not a chat message).
 * @param {any} frame parsed Pusher frame
 * @param {number} now
 */
export function parseChatFrame(frame, now) {
  const event = typeof frame?.event === 'string' ? frame.event : '';
  if (!event.endsWith('ChatMessageEvent')) return null;
  let data = frame.data;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== 'object') return null;
  const sender = data.sender && typeof data.sender === 'object' ? data.sender : {};
  const content = typeof data.content === 'string' ? data.content : typeof data.message === 'string' ? data.message : '';
  if (!content.trim()) return null;
  const username = String(sender.username ?? data.username ?? '').trim();
  const identity = sender.identity && typeof sender.identity === 'object' ? sender.identity : {};
  const parsed = parseKickContent(content);
  const color = typeof identity.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(identity.color) ? identity.color : null;
  const created = Date.parse(String(data.created_at ?? ''));
  return {
    kind: 'chat',
    id: typeof data.id === 'string' ? data.id : typeof data.id === 'number' ? String(data.id) : '',
    login: String(sender.slug ?? username).toLowerCase(),
    name: username || 'Viewer',
    text: parsed.text,
    color,
    roles: rolesFromIdentity(identity),
    emotes: parsed.emotes,
    emoteUrls: parsed.urls,
    action: false,
    ts: Number.isFinite(created) && Math.abs(created - now) < 86400000 ? created : now,
  };
}

export class KickClient extends PlatformClient {
  /**
   * @param {{channel?: string, chatroomId?: string | number, apiBase?: string, pusherUrl?: string, retryMs?: number,
   *   connectTimeoutMs?: number, subscribeTimeoutMs?: number, activityMs?: number, graceMs?: number, staleCheckMs?: number}} options
   * @param {ConstructorParameters<typeof PlatformClient>[2]} [deps]
   */
  constructor(options, deps) {
    super('kick', options, deps);
    this.slug = kickSlug(options.channel);
    this.override = /^\d{1,12}$/.test(String(options.chatroomId ?? '').trim()) ? String(options.chatroomId).trim() : '';
    this.apiBase = String(options.apiBase ?? KICK_SITE).replace(/\/+$/, '');
    this.pusherUrl = options.pusherUrl ?? PUSHER_URL;
    this.http = deps?.http ?? new HttpClient({ timeoutMs: 15000 });
    /** @type {string} */
    this.chatroomId = '';
    /** @type {WebSocket | null} */
    this.socket = null;
  }

  onStop() {
    this.chatroomId = '';
    this.socket = null;
  }

  async run() {
    this.label = this.slug || (this.override ? `#${this.override}` : '');
    if (!this.override && !SLUG.test(this.slug)) {
      this.fail('bad_config', 'invalid Kick channel');
      return;
    }
    this.setStatus('connecting', { label: this.label });
    void this.loop(this.generation);
  }

  /** @param {number} gen */
  async loop(gen) {
    while (this.alive(gen)) {
      try {
        if (!this.chatroomId) await this.resolveChatroom();
        if (!this.alive(gen)) return;
        await this.session(gen);
      } catch (e) {
        if (!this.alive(gen)) return;
        const info = classifyError(e);
        this.setStatus(info.state, { code: info.code, detail: info.detail });
      }
      if (!this.alive(gen)) return;
      await this.pause(this.options.retryMs ?? 5000);
    }
  }

  async resolveChatroom() {
    if (this.override) {
      this.chatroomId = this.override;
      return;
    }
    this.setStatus('connecting', { label: this.label });
    const ac = this.newAbort();
    let res;
    try {
      res = await this.http.request(`${this.apiBase}/api/v2/channels/${encodeURIComponent(this.slug)}`, {
        headers: { accept: 'application/json', referer: KICK_SITE + '/' },
        signal: ac.signal,
      });
    } finally {
      this.doneAbort(ac);
    }
    if (res.status === 404) throw new ChatError('user_not_found', 'error', 'channel not found');
    if (res.status === 403 || res.status === 429) throw new ChatError('blocked', 'error', `HTTP ${res.status}`);
    /** @type {any} */
    let json = null;
    try {
      json = res.json();
    } catch {
      throw new ChatError('blocked', 'error', res.ok ? 'answer is not JSON (Cloudflare?)' : `HTTP ${res.status}`);
    }
    const id = Number(json?.chatroom?.id);
    if (Number.isSafeInteger(id) && id > 0) {
      this.chatroomId = String(id);
      return;
    }
    if (json && typeof json === 'object' && json.error) throw new ChatError('blocked', 'error', String(json.error).slice(0, 60));
    if (!res.ok) throw new ChatError('network', 'error', `HTTP ${res.status}`);
    throw new ChatError('user_not_found', 'error', 'channel not found or has no chatroom');
  }

  /**
   * One Pusher connection. Resolves when it ends (the caller waits and reconnects); never rejects.
   * @param {number} gen
   * @returns {Promise<void>}
   */
  session(gen) {
    return new Promise((resolve) => {
      this.setStatus('connecting', { label: this.label });
      const ws = new WebSocket(this.pusherUrl, {
        headers: { 'user-agent': DEFAULT_UA },
        origin: KICK_SITE,
        handshakeTimeout: this.options.connectTimeoutMs ?? 15000,
        maxPayload: 1 << 20,
        perMessageDeflate: false,
      });
      this.track(ws);
      this.socket = ws;
      let lastError = '';
      let settled = false;
      let established = false;
      let subscribed = false;
      let pinged = false;
      let lastData = this.now();
      let activityMs = this.options.activityMs ?? 120000;
      /** @type {Set<ReturnType<typeof setTimeout>>} */
      const mine = new Set();
      /** @param {() => void} fn @param {number} ms */
      const timer = (fn, ms) => {
        const t = this.later(() => {
          mine.delete(t);
          fn();
        }, ms);
        mine.add(t);
        return t;
      };
      const send = (/** @type {string} */ event, /** @type {unknown} */ data) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event, data }));
      };
      const done = () => {
        if (settled) return;
        settled = true;
        for (const t of mine) this.cancel(t);
        mine.clear();
        this.sockets.delete(ws);
        if (this.socket === ws) this.socket = null;
        if (this.alive(gen)) this.setStatus('error', { code: established ? 'network' : 'connect', detail: lastError || 'connection closed' });
        resolve();
      };
      const watch = () =>
        timer(() => {
          if (settled) return;
          const idle = this.now() - lastData;
          if (idle > activityMs + (this.options.graceMs ?? 30000)) {
            lastError = 'no data from Kick';
            ws.terminate();
            return;
          }
          if (idle > activityMs && !pinged) {
            pinged = true;
            send('pusher:ping', {});
          }
          watch();
        }, this.options.staleCheckMs ?? 15000);

      timer(() => {
        if (!established) {
          lastError = 'connect timeout';
          ws.terminate();
        }
      }, (this.options.connectTimeoutMs ?? 15000) + 2000);

      ws.on('message', (raw) => {
        if (this.socket !== ws) return;
        lastData = this.now();
        pinged = false;
        /** @type {any} */
        let frame;
        try {
          frame = JSON.parse(String(raw));
        } catch {
          return;
        }
        const event = typeof frame?.event === 'string' ? frame.event : '';
        switch (event) {
          case 'pusher:connection_established': {
            established = true;
            let info = frame.data;
            if (typeof info === 'string') {
              try {
                info = JSON.parse(info);
              } catch {
                info = {};
              }
            }
            const seconds = Number(info?.activity_timeout);
            if (this.options.activityMs === undefined && Number.isFinite(seconds) && seconds > 0) activityMs = Math.min(120000, Math.max(10000, seconds * 1000));
            send('pusher:subscribe', { auth: '', channel: `chatrooms.${this.chatroomId}.v2` });
            timer(() => {
              if (!subscribed) {
                lastError = 'subscribe timeout';
                ws.terminate();
              }
            }, this.options.subscribeTimeoutMs ?? 15000);
            watch();
            break;
          }
          case 'pusher_internal:subscription_succeeded':
            if (!subscribed) {
              subscribed = true;
              this.attempt = 0;
              this.setStatus('connected', { label: this.label });
            }
            break;
          case 'pusher:ping':
            send('pusher:pong', {});
            break;
          case 'pusher:error':
            lastError = 'Pusher error';
            this.logger.debug('kick', 'pusher:error ' + String(typeof frame.data === 'string' ? frame.data : JSON.stringify(frame.data)).slice(0, 120));
            break;
          default: {
            let evt = null;
            try {
              evt = parseChatFrame(frame, this.now());
            } catch (e) {
              this.logger.debug('kick', 'bad chat frame: ' + (e instanceof Error ? e.message : e));
            }
            if (evt) this.emitMessage(evt);
          }
        }
      });
      ws.on('unexpected-response', (_req, res) => {
        lastError = `HTTP ${res.statusCode}`;
        ws.terminate();
      });
      ws.on('error', (e) => {
        lastError = e.message;
      });
      ws.on('close', done);
    });
  }
}
