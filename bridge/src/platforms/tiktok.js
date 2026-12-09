// TikTok LIVE chat connector (read only, no login).
//
// Unofficial: it talks to the same WebCast WebSocket that the TikTok web player uses. TikTok can change or block it at any time, in
// which case the Bridge shows an error state. Gifts and follows are decoded here but only forwarded by the Hub when the user switched
// them on (default OFF).
// Port of the connector of the Java mod "Take Your Stream Chat" (ijustseen). Bedrock port: King Cat Uia. MIT, see NOTICE.
//
// Flow: user name -> room id (api-live/user/room, fallback: the /live page) -> ttwid cookie (warm-up request, fallback: register API)
//   -> wss WebCast socket -> heartbeat + enter-room frames -> protobuf frames (gzip) -> messages. Every frame that asks for it is acked.
import WebSocket from 'ws';
import { DEFAULT_UA, HttpClient } from '../http.js';
import { ChatError, classifyError, PlatformClient } from './base.js';
import { buildAck, buildEnterRoom, buildHeartbeat, decode, gunzipIfNeeded, MAX_FIELD_BYTES } from './tiktokProto.js';

export const TIKTOK_SITE = 'https://www.tiktok.com';
export const WSS_BASE = 'wss://webcast-ws.tiktok.com/webcast/im/ws_proxy/ws_reuse_supplement/';
export const MAX_SEEN_IDS = 5000;
export const STANDALONE_EMOTE_TEXT = '[emote]';

const USER_RE = /^[A-Za-z0-9_.]{1,40}$/;
const ROOM_ID_JSON = /"roomId"\s*:\s*"?(\d+)"?/;
const ROOM_ID_ALT = /room_id=(\d+)/;
const EMOTE_LIST_FIELDS = [13, 14, 15, 16, 17, 18];
const ROLE_HINT_FIELDS = [9, 11, 22, 46, 61, 102];
const USER_NOT_FOUND_CODE = 19881007;

/** @param {RegExp} re @param {string} text */
function firstMatch(re, text) {
  const m = re.exec(text);
  return m ? m[1] : null;
}

/** "@Some.User", a profile / live URL or the bare name -> lower case unique id (may be invalid: check with isValidUser). @param {unknown} raw */
export function tiktokUser(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/^(?:https?:\/\/)?(?:www\.|m\.)?tiktok\.com\//i, '')
    .split(/[/?#]/)[0]
    .replace(/^@/, '')
    .toLowerCase();
}

/** @param {string} user */
export const isValidUser = (user) => USER_RE.test(user);

/** @returns {string} */
function timezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * Address of the WebCast socket (same parameters as the web player; the order is kept like in the original mod).
 * @param {string | number | bigint} roomId
 * @param {{base?: string, tz?: string, rtt?: string}} [o]
 */
export function buildWssUrl(roomId, o = {}) {
  /** @type {Array<[string, string]>} */
  const params = [
    ['version_code', '180800'], ['device_platform', 'web'], ['cookie_enabled', 'true'], ['screen_width', '1920'], ['screen_height', '1080'],
    ['browser_language', 'en-US'], ['browser_platform', 'Linux x86_64'], ['browser_name', 'Mozilla'], ['browser_version', '5.0 (X11)'],
    ['browser_online', 'true'], ['tz_name', o.tz ?? timezone()], ['app_name', 'tiktok_web'], ['sup_ws_ds_opt', '1'],
    ['update_version_code', '2.0.0'], ['compress', 'gzip'], ['webcast_language', 'en'], ['ws_direct', '1'], ['aid', '1988'],
    ['live_id', '12'], ['app_language', 'en'], ['client_enter', '1'], ['room_id', String(roomId)], ['identity', 'audience'],
    ['history_comment_count', '6'], ['last_rtt', o.rtt ?? (100 + Math.random() * 100).toFixed(3)], ['heartbeat_duration', '10000'],
    ['resp_content_type', 'protobuf'], ['did_rule', '3'],
  ];
  return (o.base ?? WSS_BASE) + '?' + new URLSearchParams(params).toString();
}

/** Text that is at least 75 % printable, else "" (binary noise that was decoded as text). @param {string} value */
export function readableText(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  let printable = 0;
  let total = 0;
  for (const ch of value) {
    const cp = /** @type {number} */ (ch.codePointAt(0));
    total++;
    if (cp === 9 || cp === 10 || cp === 13 || (!(cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)) && cp !== 0xfffd)) printable++;
  }
  return printable * 4 < total * 3 ? '' : value.trim();
}

/** @param {...string} values */
function firstNonBlank(...values) {
  for (const v of values) if (typeof v === 'string' && v.trim()) return v.trim();
  return '';
}

/** @param {import('./tiktokProto.js').ProtoMessage} user */
function userHints(user) {
  /** @type {string[]} */
  const parts = [];
  const add = (/** @type {string} */ s) => {
    const r = readableText(s);
    if (r) parts.push(r);
  };
  for (const f of ROLE_HINT_FIELDS) {
    add(user.string(f));
    try {
      const nested = user.message(f);
      add(nested.string(1));
      add(nested.string(2));
      add(nested.string(3));
      for (const badge of nested.messages(1)) {
        add(badge.string(1));
        add(badge.string(2));
        add(badge.string(3));
      }
    } catch {
      /* not a message: the plain string above is all we can use */
    }
  }
  return parts.join(' ').toLowerCase();
}

/** @param {import('./tiktokProto.js').ProtoMessage} user */
function followStatus(user) {
  try {
    const a = user.message(22).varint(3);
    return a > 0 ? a : user.message(64).varint(3);
  } catch {
    return 0;
  }
}

/** @param {string} haystack @param {string[]} needles */
const containsAny = (haystack, needles) => needles.some((n) => haystack.includes(n));

/** Who sent it, and which badges they carry. @param {import('./tiktokProto.js').ProtoMessage} user */
export function extractUser(user) {
  const displayName = firstNonBlank(user.string(3), user.string(38)) || 'Viewer';
  let uniqueId = firstNonBlank(user.string(38), user.string(3));
  if (!uniqueId && user.varint(1) !== 0) uniqueId = user.idString(1);
  if (!uniqueId) uniqueId = displayName;
  const hints = userHints(user);
  return {
    uniqueId,
    displayName,
    roles: {
      follower: followStatus(user) >= 1,
      subscriber: containsAny(hints, ['subscriber', 'subscribe', 'member', 'fanclub', 'fan_club']),
      moderator: containsAny(hints, ['moderator', 'admin']),
      broadcaster: containsAny(hints, ['anchor', 'host', 'owner', 'streamer']),
    },
  };
}

/** @param {import('./tiktokProto.js').ProtoMessage} msg @param {number} field */
function userOf(msg, field) {
  try {
    return extractUser(msg.message(field));
  } catch {
    return { uniqueId: 'Viewer', displayName: 'Viewer', roles: { follower: false, subscriber: false, moderator: false, broadcaster: false } };
  }
}

/** @param {string} v */
function httpUrl(v) {
  const t = typeof v === 'string' ? v.trim() : '';
  return /^https?:\/\//i.test(t) ? t : null;
}

/** Image URL of a TikTok "Image" message (urls in field 1, uri in field 2). @param {import('./tiktokProto.js').ProtoMessage} image */
export function imageUrl(image) {
  const direct = httpUrl(image.string(1));
  if (direct) return direct;
  for (const u of image.strings(1)) {
    const h = httpUrl(u);
    if (h) return h;
  }
  const uri = image.string(2).trim();
  const fromUri = httpUrl(uri);
  if (fromUri) return fromUri;
  return /^[\w\-./]{1,200}$/.test(uri) ? `https://p16-webcast.tiktokcdn.com/img/${uri}~tplv-obj.png` : null;
}

/** An emote description (id in 1, image in 2) -> {key, url}: the key identifies the emote, the url is only set when it is https. @param {import('./tiktokProto.js').ProtoMessage} details */
function emoteInfo(details) {
  const url = imageUrl(details.message(2));
  const key = url ?? details.string(1).trim();
  if (!key) return null;
  return { key, url: url && url.startsWith('https://') ? url : null };
}

/**
 * Where an emote sits in the text: its "[name]" token, or the single character at the given place.
 * @param {string} text @param {number} place
 * @returns {[number, number] | null}
 */
export function emoteRange(text, place) {
  if (!text) return null;
  let start = place;
  if (start > 0 && start <= text.length && text[start - 1] === '[') start--;
  if (start < 0 || start >= text.length) return null;
  if (text[start] === '[') {
    const end = text.indexOf(']', start);
    if (end > start && end - start <= 40) return [start, end];
  }
  const open = text.lastIndexOf('[', start);
  const close = text.indexOf(']', start);
  if (open >= 0 && close > open && close - open <= 40) return [open, close];
  const c = text.charCodeAt(start);
  if (c >= 0xdc00 && c <= 0xdfff && start > 0) start--;
  const cp = /** @type {number} */ (text.codePointAt(start));
  const end = start + (cp > 0xffff ? 2 : 1) - 1;
  return end >= text.length ? null : [start, end];
}

/**
 * Emote ranges of a chat message. @param {import('./tiktokProto.js').ProtoMessage} chat @param {string} text
 * @returns {{emotes: Array<{start: number, end: number}>, urls: Record<string, string>}}
 */
export function parseChatEmotes(chat, text) {
  /** @type {Array<{place: number, url: string | null}>} */
  const entries = [];
  for (const f of EMOTE_LIST_FIELDS) {
    let subs = [];
    try {
      subs = chat.messages(f);
    } catch {
      continue;
    }
    for (const sub of subs) {
      try {
        const info = emoteInfo(sub.message(2));
        if (info) entries.push({ place: sub.varint(1), url: info.url });
      } catch {
        /* skip a broken entry */
      }
    }
  }
  entries.sort((a, b) => a.place - b.place);
  /** @type {Array<{start: number, end: number}>} */
  const emotes = [];
  /** @type {Record<string, string>} */
  const urls = {};
  const used = new Set();
  for (const e of entries) {
    const r = emoteRange(text, e.place);
    if (!r) continue;
    const id = `${r[0]}:${r[1]}`;
    if (used.has(id)) continue;
    used.add(id);
    emotes.push({ start: r[0], end: r[1] });
    if (e.url) urls[text.slice(r[0], r[1] + 1)] = e.url;
  }
  return { emotes, urls };
}

/** @param {import('./tiktokProto.js').ProtoMessage} chat */
function chatText(chat) {
  const direct = readableText(chat.string(3));
  if (direct) return direct;
  try {
    const nested = readableText(chat.message(3).string(1));
    if (nested) return nested;
  } catch {
    /* fall through */
  }
  try {
    return readableText(chat.message(29).string(1));
  } catch {
    return '';
  }
}

/** Message id: the one inside the payload (common.msgId), else the one of the wrapper. @param {import('./tiktokProto.js').ProtoMessage} msg @param {string} wrapperId */
function messageId(msg, wrapperId) {
  try {
    const inner = msg.message(1).idString(2);
    if (inner !== '0') return inner;
  } catch {
    /* use the wrapper */
  }
  return wrapperId === '0' ? '' : wrapperId;
}

/**
 * One WebCast message -> Bridge event.
 * @param {string} method e.g. "WebcastChatMessage"
 * @param {Buffer} payload
 * @param {string} wrapperId exact decimal id of the wrapper
 * @param {number} now
 * @returns {null | {type: 'ended'} | {type: 'chat' | 'gift' | 'follow', id: string, evt: Record<string, any>}}
 */
export function parseWebcastMessage(method, payload, wrapperId, now) {
  try {
    const is = (/** @type {string} */ suffix) => typeof method === 'string' && method.endsWith(suffix);
    if (is('WebcastEmoteChatMessage')) {
      const chat = decode(payload);
      const info = emoteInfo(chat.message(3));
      if (!info) return null;
      const u = userOf(chat, 2);
      return {
        type: 'chat',
        id: messageId(chat, wrapperId),
        evt: {
          kind: 'chat', login: u.uniqueId, name: u.displayName, text: STANDALONE_EMOTE_TEXT, roles: u.roles,
          emotes: [{ start: 0, end: STANDALONE_EMOTE_TEXT.length - 1 }], emoteUrls: info.url ? { [STANDALONE_EMOTE_TEXT]: info.url } : {}, action: false, ts: now,
        },
      };
    }
    if (is('WebcastChatMessage')) {
      const chat = decode(payload);
      const text = chatText(chat);
      if (!text) return null;
      const u = userOf(chat, 2);
      const e = parseChatEmotes(chat, text);
      return {
        type: 'chat',
        id: messageId(chat, wrapperId),
        evt: { kind: 'chat', login: u.uniqueId, name: u.displayName, text, roles: u.roles, emotes: e.emotes, emoteUrls: e.urls, action: false, ts: now },
      };
    }
    if (is('WebcastGiftMessage')) {
      const gift = decode(payload);
      const details = gift.message(15);
      // a streakable gift (type 1) is announced once, when its streak ends
      if (details.varint(11) === 1 && gift.varint(9) === 0) return null;
      const u = userOf(gift, 7);
      return {
        type: 'gift',
        id: messageId(gift, wrapperId),
        evt: { kind: 'gift', login: u.uniqueId, name: u.displayName, text: readableText(details.string(16)), count: Math.max(1, gift.varint(5)), roles: u.roles, ts: now },
      };
    }
    if (is('WebcastSocialMessage')) {
      const social = decode(payload);
      const d = social.message(1).message(8);
      if (!`${d.string(1)} ${d.string(2)}`.toLowerCase().includes('follow')) return null;
      const u = userOf(social, 2);
      return { type: 'follow', id: messageId(social, wrapperId), evt: { kind: 'follow', login: u.uniqueId, name: u.displayName, text: '', roles: u.roles, ts: now } };
    }
    if (is('WebcastControlMessage')) {
      return decode(payload).varint(2) === 3 ? { type: 'ended' } : null;
    }
  } catch {
    /* a message we cannot read is skipped, never fatal */
  }
  return null;
}

export class TikTokClient extends PlatformClient {
  /**
   * @param {{channel: string, apiBase?: string, wssBase?: string, retryMs?: number, reconnectMs?: number, heartbeatMs?: number,
   *   staleMs?: number, staleCheckMs?: number, connectTimeoutMs?: number}} options
   * @param {ConstructorParameters<typeof PlatformClient>[2]} [deps]
   */
  constructor(options, deps) {
    super('tiktok', options, deps);
    this.user = tiktokUser(options.channel);
    this.site = String(options.apiBase ?? TIKTOK_SITE).replace(/\/+$/, '');
    this.wssBase = options.wssBase ?? WSS_BASE;
    this.http = deps?.http ?? new HttpClient({ timeoutMs: 15000 });
    this.roomId = '';
    this.ttwid = '';
    /** @type {Set<string>} */
    this.seen = new Set();
    /** @type {WebSocket | null} */
    this.socket = null;
  }

  onStop() {
    this.roomId = '';
    this.seen = new Set();
    this.socket = null;
  }

  async run() {
    this.label = this.user ? '@' + this.user : '';
    if (!isValidUser(this.user)) {
      this.fail('bad_config', 'invalid TikTok user name');
      return;
    }
    this.setStatus('connecting', { label: this.label });
    void this.loop(this.generation);
  }

  /** @param {number} gen */
  async loop(gen) {
    while (this.alive(gen)) {
      let wait = this.options.retryMs ?? 10000;
      try {
        if (!this.roomId) {
          this.setStatus('connecting', { label: this.label });
          this.roomId = await this.resolveRoom();
        }
        if (!this.alive(gen)) return;
        if (!this.ttwid) this.ttwid = await this.fetchTtwid();
        if (!this.alive(gen)) return;
        const end = await this.session(gen);
        if (!this.alive(gen)) return;
        if (end.handshakeFailed) this.ttwid = '';
        if (end.ended || !end.connected) this.roomId = '';
        else wait = this.options.reconnectMs ?? 3000; // a live socket dropped: same room, quick retry
      } catch (e) {
        if (!this.alive(gen)) return;
        const info = classifyError(e);
        this.setStatus(info.state, { code: info.code, detail: info.detail });
        this.roomId = '';
        this.seen.clear();
      }
      if (!this.alive(gen)) return;
      await this.pause(wait);
    }
  }

  /** @param {string} url @param {{json?: unknown, headers?: Record<string, string>}} [o] */
  async http1(url, o = {}) {
    const ac = this.newAbort();
    try {
      return await this.http.request(url, {
        method: o.json !== undefined ? 'POST' : 'GET',
        json: o.json,
        headers: { referer: this.site + '/', 'accept-language': 'en-US,en;q=0.9', ...(o.headers ?? {}) },
        signal: ac.signal,
      });
    } finally {
      this.doneAbort(ac);
    }
  }

  /** @returns {Promise<string>} */
  async resolveRoom() {
    const api = `${this.site}/api-live/user/room/?aid=1988&sourceType=54&uniqueId=${encodeURIComponent(this.user)}`;
    const res = await this.http1(api);
    if (res.status === 403 || res.status === 429) throw new ChatError('blocked', 'error', `HTTP ${res.status}`);
    /** @type {any} */
    let json = null;
    try {
      json = res.json();
    } catch {
      /* not JSON: use the page fallback below */
    }
    if (json && Number(json.statusCode) === USER_NOT_FOUND_CODE) throw new ChatError('user_not_found', 'error', 'TikTok user not found');
    const u = json?.data?.user;
    /** @type {string | null} */
    let roomId = null;
    let status = null;
    if (u && typeof u === 'object') {
      if (u.roomId !== undefined && u.roomId !== null) roomId = typeof u.roomId === 'number' ? firstMatch(ROOM_ID_JSON, res.text) : String(u.roomId);
      if (u.status !== undefined && u.status !== null) status = Number(u.status);
    }
    if (status !== null && status !== 2) throw new ChatError('not_live', 'offline', `not live (status ${status})`);
    if (roomId && /^\d+$/.test(roomId) && roomId !== '0') return roomId;
    const page = await this.http1(`${this.site}/@${encodeURIComponent(this.user)}/live`);
    const id = firstMatch(ROOM_ID_JSON, page.text) ?? firstMatch(ROOM_ID_ALT, page.text);
    if (id && id !== '0') return id;
    throw new ChatError('no_live_room', 'offline', 'no live room found (offline or unknown user)');
  }

  /** The ttwid cookie that the WebCast socket wants. @returns {Promise<string>} */
  async fetchTtwid() {
    const have = () => this.http.jar.get('ttwid') ?? '';
    for (const url of [`${this.site}/`, `${this.site}/@${encodeURIComponent(this.user)}/live`]) {
      await this.http1(url);
      if (have()) return have();
    }
    const res = await this.http1(`${this.site}/ttwid/union/register/`, {
      json: { region: 'us', aid: 1988, needFid: false, service: 'www.tiktok.com', migrate_info: { ticket: '', source: 'node' }, cbUrlProtocol: 'https', union: true },
      headers: { origin: this.site, accept: 'application/json' },
    });
    if (have()) return have();
    throw new ChatError('blocked', 'error', res.ok ? 'ttwid cookie missing' : `ttwid register HTTP ${res.status}`);
  }

  cookieHeader() {
    let c = this.http.jar.header(this.site + '/');
    if (!/(^|;\s*)ttwid=/.test(c)) c = c ? `${c}; ttwid=${this.ttwid}` : `ttwid=${this.ttwid}`;
    return c;
  }

  /**
   * One WebSocket connection. Resolves when it is over; never rejects.
   * @param {number} gen
   * @returns {Promise<{connected: boolean, ended: boolean, handshakeFailed: boolean}>}
   */
  session(gen) {
    return new Promise((resolve) => {
      const room = this.roomId;
      this.setStatus('connecting', { label: this.label });
      const ws = new WebSocket(buildWssUrl(room, { base: this.wssBase }), {
        headers: {
          cookie: this.cookieHeader(), 'user-agent': DEFAULT_UA, referer: this.site + '/', 'accept-language': 'en-US,en;q=0.9', 'cache-control': 'no-cache',
        },
        origin: this.site,
        handshakeTimeout: this.options.connectTimeoutMs ?? 15000,
        maxPayload: MAX_FIELD_BYTES,
        perMessageDeflate: false,
      });
      this.track(ws);
      this.socket = ws;
      const result = { connected: false, ended: false, handshakeFailed: false };
      let lastError = '';
      let settled = false;
      let lastData = this.now();
      /** @type {Set<ReturnType<typeof setTimeout>>} */
      const mine = new Set();
      /** @param {() => void} fn @param {number} ms */
      const timer = (fn, ms) => {
        const t = this.later(() => {
          mine.delete(t);
          fn();
        }, ms);
        mine.add(t);
      };
      const send = (/** @type {Buffer} */ frame) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(frame, { binary: true }, () => {});
      };
      const done = () => {
        if (settled) return;
        settled = true;
        for (const t of mine) this.cancel(t);
        mine.clear();
        this.sockets.delete(ws);
        if (this.socket === ws) this.socket = null;
        if (this.alive(gen) && !result.ended) this.setStatus('error', { code: result.connected ? 'network' : 'connect', detail: lastError || 'connection closed' });
        resolve(result);
      };
      const heartbeat = () =>
        timer(() => {
          send(buildHeartbeat(room));
          heartbeat();
        }, this.options.heartbeatMs ?? 10000);
      const watch = () =>
        timer(() => {
          if (this.now() - lastData > (this.options.staleMs ?? 60000)) {
            lastError = 'no data for too long';
            ws.terminate();
            return;
          }
          watch();
        }, this.options.staleCheckMs ?? 5000);

      ws.on('open', () => {
        lastData = this.now();
        send(buildHeartbeat(room));
        send(buildEnterRoom(room));
        heartbeat();
        watch();
        timer(() => {
          if (!result.connected) {
            lastError = 'no answer from TikTok';
            ws.terminate();
          }
        }, this.options.connectTimeoutMs ?? 15000);
      });

      ws.on('message', (raw, isBinary) => {
        if (this.socket !== ws || !isBinary) return;
        lastData = this.now();
        if (!result.connected) {
          result.connected = true;
          this.attempt = 0;
          this.setStatus('connected', { label: this.label });
        }
        try {
          this.onFrame(/** @type {Buffer} */ (raw), send, () => {
            result.ended = true;
            this.setStatus('offline', { code: 'not_live', detail: 'the live has ended' });
            ws.terminate();
          });
        } catch (e) {
          this.logger.debug('tiktok', 'frame skipped: ' + (e instanceof Error ? e.message : e));
        }
      });
      ws.on('unexpected-response', (_req, res) => {
        lastError = `HTTP ${res.statusCode}`;
        result.handshakeFailed = true;
        ws.terminate();
      });
      ws.on('error', (e) => {
        lastError = e.message;
      });
      ws.on('close', done);
    });
  }

  /**
   * @param {Buffer} buf one binary WebSocket message
   * @param {(frame: Buffer) => void} send
   * @param {() => void} onEnded
   */
  onFrame(buf, send, onEnded) {
    const frame = decode(buf);
    if (frame.string(7) !== 'msg') return;
    const response = decode(gunzipIfNeeded(frame.bytes(8)));
    const ext = response.bytes(5);
    if (response.varint(9) !== 0 && ext.length > 0) send(buildAck(frame.idString(2), ext));
    for (const m of response.messages(1)) {
      const parsed = parseWebcastMessage(m.string(1), m.bytes(2), m.idString(3), this.now());
      if (!parsed) continue;
      if (parsed.type === 'ended') {
        onEnded();
        return;
      }
      if (!this.markSeen(parsed.id)) continue;
      this.emitMessage({ ...parsed.evt, id: parsed.id });
    }
  }

  /** True when the message is new. @param {string} id */
  markSeen(id) {
    if (!id) return true;
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    if (this.seen.size > MAX_SEEN_IDS) this.seen.delete(/** @type {string} */ (this.seen.values().next().value));
    return true;
  }
}
