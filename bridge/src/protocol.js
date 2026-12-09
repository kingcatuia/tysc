// Wire protocol between the Bridge and the Behavior Pack (docs/ARCHITECTURE.md sections 3 and 4).
// Pure functions only: no sockets, no timers. The golden samples in test/fixtures/wire.json must match byte for byte.
//
//   Bridge -> add-on : one Bedrock command line  `scriptevent tysc:<kind> <one-line JSON>`
//   add-on -> Bridge : scoreboard participants   `TYSC1.<base64url(JSON)>.<n>`   (see extractControlTokens)

import { uclass } from './unicode.js';

export const PROTOCOL_VERSION = 1;
export const PLATFORMS = ['twitch', 'youtube', 'kick', 'tiktok'];
export const PLATFORM_CODE = { twitch: 'tw', youtube: 'yt', kick: 'kk', tiktok: 'tt' };
export const CODE_PLATFORM = { tw: 'twitch', yt: 'youtube', kk: 'kick', tt: 'tiktok' };
export const PLATFORM_LABEL = { twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick', tiktok: 'TikTok' };
export const STATES = ['idle', 'connecting', 'connected', 'offline', 'error', 'disabled'];
export const ERROR_CODES = ['not_live', 'no_live_room', 'no_live_chat', 'user_not_found', 'blocked', 'network', 'bad_config', 'connect', 'generic'];
export const NOTICE_CODES = ['ctl_ok', 'ctl_err', 'bridge_stopping', 'bad_command'];
export const CONTROL_ACTIONS = ['hello', 'start', 'stop', 'set', 'test'];

/** Hard limit of one scriptevent payload (UTF-16 code units). */
export const MAX_PAYLOAD = 900;
export const MAX_EMOTES = 8;
export const LIMITS = { id: 40, login: 40, name: 32, gift: 60, detail: 80, label: 40, channel: 100, notice: 40, hello: 60 };

// ---------------------------------------------------------------------------------------------- characters
// The set must stay identical to CONTROL_RE of the add-on (scripts/text.js) plus U+034F, otherwise the add-on would
// re-clean the text and the emote index ranges would no longer fit. It is generated from numbers on purpose.
const STRIP_RANGES = [
  [0x00, 0x1f],
  [0x7f, 0x9f],
  [0x2028, 0x2029],
  [0xfeff, 0xfeff],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0x034f, 0x034f],
  [0xa7, 0xa7], // the section sign starts Minecraft formatting codes
];
/** "@" is sent as a JSON escape so that a selector can never be expanded inside the command line. */
const AT_ESCAPED = '\\' + 'u' + '0040';
const MARK_RE = new RegExp(`^[${uclass(['M'])}]$`, 'u'); // = /^\p{M}$/u, also on a Node.js without ICU (the Android app)

/** @param {number} cp */
function isStripped(cp) {
  for (const [a, b] of STRIP_RANGES) if (cp >= a && cp <= b) return true;
  return false;
}

/** @param {number} cp true when the code point continues the previous character (NFC works inside such a cluster) */
function continuesCluster(cp) {
  if (cp < 0x300) return false;
  if (cp >= 0x1160 && cp <= 0x11ff) return true; // Hangul medial vowels / final consonants
  return MARK_RE.test(String.fromCodePoint(cp));
}

/**
 * Cleans a string for the wire and maps emote ranges (inclusive UTF-16 indices of the RAW text) onto the cleaned text.
 * Removes control characters, zero width characters and "§", turns CR/LF/TAB into spaces, NFC-normalises, trims and
 * truncates (code point safe, "..." as one ellipsis character) to maxUnits UTF-16 units.
 * @param {unknown} input
 * @param {number} maxUnits
 * @param {Array<{start:number,end:number}|[number,number]>} [ranges]
 * @param {boolean} [ellipsis] false = hard cut (ids)
 * @returns {{text:string, ranges:Array<[number,number]>, truncated:boolean}}
 */
export function sanitiseText(input, maxUnits, ranges = [], ellipsis = true) {
  const raw = typeof input === 'string' ? input : input === null || input === undefined ? '' : String(input);
  const n = raw.length;
  const startMap = new Array(n).fill(-1);
  const endMap = new Array(n).fill(-1);
  let out = '';
  let cluster = '';
  /** @type {number[]} */
  let clusterIdx = [];
  const flush = () => {
    if (cluster === '') return;
    let nf = cluster;
    try {
      nf = cluster.normalize('NFC');
    } catch {
      /* keep */
    }
    const a = out.length;
    out += nf;
    const b = out.length - 1;
    for (const i of clusterIdx) {
      startMap[i] = a;
      endMap[i] = b;
    }
    cluster = '';
    clusterIdx = [];
  };
  for (let i = 0; i < n; ) {
    const cp = /** @type {number} */ (raw.codePointAt(i));
    const len = cp > 0xffff ? 2 : 1;
    if (cp >= 0xd800 && cp <= 0xdfff) {
      i += 1; // lone surrogate
      continue;
    }
    let ch = raw.slice(i, i + len);
    if (cp === 9 || cp === 10 || cp === 13) ch = ' ';
    else if (isStripped(cp)) {
      i += len;
      continue;
    }
    if (!continuesCluster(cp)) flush();
    cluster += ch;
    for (let k = 0; k < len; k++) clusterIdx.push(i + k);
    i += len;
  }
  flush();

  const lead = out.length - out.trimStart().length;
  let text = out.trim();
  let bodyLen = text.length;
  let truncated = false;
  if (text.length > maxUnits) {
    truncated = true;
    let keep = Math.max(0, maxUnits - (ellipsis ? 1 : 0));
    if (keep > 0) {
      const last = text.charCodeAt(keep - 1);
      if (last >= 0xd800 && last <= 0xdbff) keep--;
    }
    text = text.slice(0, keep);
    if (ellipsis) text = text.trimEnd();
    bodyLen = text.length;
    if (ellipsis) text += '…';
  }

  /** @type {Array<[number, number]>} */
  const mapped = [];
  for (const r of ranges) {
    const s = Array.isArray(r) ? r[0] : r.start;
    const e = Array.isArray(r) ? r[1] : r.end;
    if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e < s || s >= n) continue;
    const hi = Math.min(e, n - 1);
    let ns = -1;
    for (let i = s; i <= hi; i++) {
      if (startMap[i] >= 0) {
        ns = startMap[i];
        break;
      }
    }
    let ne = -1;
    for (let i = hi; i >= s; i--) {
      if (endMap[i] >= 0) {
        ne = endMap[i];
        break;
      }
    }
    if (ns < 0 || ne < ns) continue;
    ns = Math.max(0, ns - lead);
    ne -= lead;
    if (ne < 0 || ns >= bodyLen || ne >= bodyLen) continue; // clipped by trimming or truncation: never send half an emote
    mapped.push([ns, ne]);
  }
  mapped.sort((a, b) => a[0] - b[0]);
  /** @type {Array<[number, number]>} */
  const finalRanges = [];
  for (const r of mapped) {
    const prev = finalRanges[finalRanges.length - 1];
    if (prev && r[0] <= prev[1]) continue;
    if (finalRanges.length < MAX_EMOTES) finalRanges.push(r);
  }
  return { text, ranges: finalRanges, truncated };
}

/** @param {unknown} v @param {number} max @param {boolean} [ellipsis] */
function field(v, max, ellipsis = true) {
  return sanitiseText(v, max, [], ellipsis).text;
}

/** @param {unknown} v @param {number} lo @param {number} hi @param {number} dflt */
function clampInt(v, lo, hi, dflt) {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, Math.floor(n)));
}

/** One line of compact JSON with every "@" escaped. @param {unknown} obj */
export function jsonLine(obj) {
  return JSON.stringify(obj).split('@').join(AT_ESCAPED);
}

// ---------------------------------------------------------------------------------------------- chat messages
/** @param {unknown} color integer 0xRRGGBB, "RRGGBB" or "#RRGGBB" @returns {string} "" when unusable */
export function colorHex(color) {
  if (typeof color === 'number' && Number.isInteger(color) && color >= 0 && color <= 0xffffff) {
    return color.toString(16).toUpperCase().padStart(6, '0');
  }
  if (typeof color === 'string') {
    const m = /^#?([0-9a-fA-F]{6})$/.exec(color.trim());
    if (m) return m[1].toUpperCase();
  }
  return '';
}

/** @param {any} roles order f, s, v, m, h */
export function roleFlags(roles) {
  const r = roles && typeof roles === 'object' ? roles : {};
  let out = '';
  if (r.follower) out += 'f';
  if (r.subscriber) out += 's';
  if (r.vip) out += 'v';
  if (r.moderator) out += 'm';
  if (r.broadcaster || r.host) out += 'h';
  return out;
}

/**
 * Normalised (clean, length-limited) message ready for serialisation. Returns null when there is nothing to send.
 * @param {any} msg {kind:'chat'|'gift'|'follow', platform, id, login, name, text, color, roles, emotes:[{start,end}], action, count, ts}
 * @param {{maxChars?:number}} [options]
 */
export function normaliseMessage(msg, options = {}) {
  if (!msg || typeof msg !== 'object') return null;
  const maxChars = clampInt(options.maxChars, 1, 300, 200);
  const kind = msg.kind === 'gift' || msg.kind === 'g' ? 'g' : msg.kind === 'follow' || msg.kind === 'f' ? 'f' : 'c';
  const platform = PLATFORM_CODE[msg.platform] ?? (CODE_PLATFORM[msg.platform] ? msg.platform : null);
  if (!platform) return null;
  const login = field(msg.login, LIMITS.login, false);
  const name = field(msg.name, LIMITS.name) || login;
  const id = field(msg.id, LIMITS.id, false);
  let text = '';
  /** @type {Array<[number, number]>} */
  let emotes = [];
  if (kind === 'c') {
    const s = sanitiseText(msg.text, maxChars, Array.isArray(msg.emotes) ? msg.emotes : []);
    text = s.text;
    emotes = s.ranges;
    if (text === '') return null;
  } else if (kind === 'g') {
    text = field(msg.text, Math.min(maxChars, LIMITS.gift));
  }
  if (kind !== 'c' && !name) return null;
  /** @type {Record<string, unknown>} */
  const o = { kind, p: platform, i: id, u: login, n: name, m: text };
  const c = colorHex(msg.color);
  if (c) o.c = c;
  const r = roleFlags(msg.roles);
  if (r) o.r = r;
  if (emotes.length) o.e = emotes;
  if (kind === 'c' && msg.action) o.a = 1;
  if (kind === 'g') o.x = clampInt(msg.count, 1, 99999, 1);
  if (typeof msg.ts === 'number' && Number.isFinite(msg.ts) && msg.ts > 0) o.t = Math.floor(msg.ts);
  return o;
}

/** Serialises a normalised message in canonical key order (v,k,p,i,u,n,m,c,r,e,a,x,t). @param {any} o */
export function serialiseMessage(o) {
  /** @type {Record<string, unknown>} */
  const w = { v: PROTOCOL_VERSION, k: o.kind, p: o.p, i: o.i, u: o.u, n: o.n, m: o.m };
  for (const key of ['c', 'r', 'e', 'a', 'x', 't']) if (o[key] !== undefined) w[key] = o[key];
  return jsonLine(w);
}

/**
 * Chat / gift / follow event -> payload string (<= MAX_PAYLOAD). Shrinks the text first, then drops the emote ranges.
 * @param {any} msg
 * @param {{maxChars?:number}} [options]
 * @returns {string | null}
 */
export function encodeMessage(msg, options = {}) {
  let budget = clampInt(options.maxChars, 1, 300, 200);
  let norm = normaliseMessage(msg, { maxChars: budget });
  if (!norm) return null;
  let payload = serialiseMessage(norm);
  for (let guard = 0; payload.length > MAX_PAYLOAD && guard < 12; guard++) {
    budget = Math.max(1, budget - Math.max(8, payload.length - MAX_PAYLOAD));
    norm = normaliseMessage(msg, { maxChars: budget });
    if (!norm) return null;
    payload = serialiseMessage(norm);
    if (budget === 1) break;
  }
  if (payload.length > MAX_PAYLOAD && norm.e) {
    delete norm.e;
    payload = serialiseMessage(norm);
  }
  if (payload.length > MAX_PAYLOAD) {
    // pathological identity fields: keep only what is needed
    norm.i = '';
    norm.u = norm.u.slice(0, 16);
    norm.n = norm.n.slice(0, 16);
    payload = serialiseMessage(norm);
  }
  return payload.length > MAX_PAYLOAD ? null : payload;
}

// ---------------------------------------------------------------------------------------------- other payloads
/**
 * @param {{platform:string, state:string, code?:string, detail?:string, label?:string}} s
 * @returns {string}
 */
export function encodeStatus(s) {
  const code = typeof s.code === 'string' && ERROR_CODES.includes(s.code) ? s.code : s.code ? 'generic' : '';
  return jsonLine({
    v: PROTOCOL_VERSION,
    p: PLATFORM_CODE[/** @type {'twitch'} */ (s.platform)] ?? s.platform,
    s: STATES.includes(s.state) ? s.state : 'error',
    c: code,
    d: field(s.detail, LIMITS.detail),
    n: field(s.label, LIMITS.label),
  });
}

/**
 * @param {{bridgeVersion:string, now:number, lang:string, platforms:Record<string,{state:string,enabled:boolean,channel:string}>}} h
 */
export function encodeHello(h) {
  const build = (chMax) => {
    /** @type {Record<string, unknown>} */
    const pf = {};
    for (const name of PLATFORMS) {
      const p = h.platforms?.[name];
      if (!p) continue;
      pf[PLATFORM_CODE[name]] = { s: STATES.includes(p.state) ? p.state : 'idle', en: p.enabled === true, ch: field(p.channel, chMax) };
    }
    return jsonLine({ v: PROTOCOL_VERSION, b: field(h.bridgeVersion, 20), t: Math.floor(h.now), lang: h.lang === 'en' ? 'en' : 'vi', pf });
  };
  let out = build(LIMITS.hello);
  if (out.length > MAX_PAYLOAD) out = build(16);
  return out;
}

/** @param {number} now */
export function encodePing(now) {
  return jsonLine({ v: PROTOCOL_VERSION, t: Math.floor(now) });
}

/** @param {number} q */
export function encodeAck(q) {
  return jsonLine({ v: PROTOCOL_VERSION, q: Math.max(0, Math.floor(q)) });
}

/** @param {string} code @param {string[]} [args] */
export function encodeNotice(code, args = []) {
  /** @type {Record<string, unknown>} */
  const o = { v: PROTOCOL_VERSION, c: NOTICE_CODES.includes(code) ? code : 'ctl_err' };
  const a = args.slice(0, 3).map((x) => field(x, LIMITS.notice));
  if (a.length) o.a = a;
  return jsonLine(o);
}

/** Bedrock command line for one payload. @param {string} id e.g. "tysc:msg" @param {string} payload */
export function buildScripteventCommand(id, payload) {
  return `scriptevent ${id} ${payload}`;
}

// ---------------------------------------------------------------------------------------------- control channel
export const CONTROL_TOKEN_SOURCE = 'TYSC1\\.([A-Za-z0-9_-]{4,900})\\.(\\d{1,9})';

/** @param {string} b64 @returns {string | null} */
export function decodeBase64urlUtf8(b64) {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(b64)) return null;
    return Buffer.from(b64, 'base64url').toString('utf8');
  } catch {
    return null;
  }
}

/** @param {any} v @returns {string[] | null} platform names (null = all) */
function platformList(v) {
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const code of v) {
    const name = typeof code === 'string' ? CODE_PLATFORM[/** @type {'tw'} */ (code)] ?? (PLATFORMS.includes(code) ? code : undefined) : undefined;
    if (name && !out.includes(name)) out.push(name);
  }
  return out.length ? out : null;
}

/**
 * Validates a decoded control object (add-on -> Bridge).
 * @param {any} obj
 * @returns {{q:number, a:string, platforms?:string[]|null, platform?:string, enabled?:boolean, channel?:string, gifts?:boolean, follows?:boolean, text?:string} | null}
 */
export function parseControl(obj) {
  if (!obj || typeof obj !== 'object' || obj.v !== PROTOCOL_VERSION) return null;
  if (!Number.isInteger(obj.q) || obj.q < 0) return null;
  const q = obj.q;
  switch (obj.a) {
    case 'hello':
      return { q, a: 'hello' };
    case 'start':
    case 'stop':
      return { q, a: obj.a, platforms: platformList(obj.p) };
    case 'set': {
      const name = typeof obj.p === 'string' ? CODE_PLATFORM[/** @type {'tw'} */ (obj.p)] ?? (PLATFORMS.includes(obj.p) ? obj.p : undefined) : undefined;
      if (!name) return null;
      /** @type {any} */
      const r = { q, a: 'set', platform: name };
      if (typeof obj.en === 'boolean') r.enabled = obj.en;
      if (typeof obj.ch === 'string') r.channel = field(obj.ch, LIMITS.channel);
      if (name === 'tiktok') {
        if (typeof obj.gift === 'boolean') r.gifts = obj.gift;
        if (typeof obj.follow === 'boolean') r.follows = obj.follow;
      }
      return r;
    }
    case 'test':
      return { q, a: 'test', text: field(obj.m, 200) };
    default:
      return null;
  }
}

/**
 * Finds every control token in free text (the exact layout of `scoreboard players list` is irrelevant).
 * @param {string} text
 * @returns {Array<{token:string, q:number, control:NonNullable<ReturnType<typeof parseControl>>}>} ascending by q
 */
export function extractControlTokens(text) {
  const re = new RegExp(CONTROL_TOKEN_SOURCE, 'g');
  /** @type {Array<{token:string, q:number, control:any}>} */
  const found = [];
  const seen = new Set();
  for (const m of String(text ?? '').matchAll(re)) {
    const token = m[0];
    if (seen.has(token)) continue;
    seen.add(token);
    const json = decodeBase64urlUtf8(m[1]);
    if (json === null) continue;
    let obj;
    try {
      obj = JSON.parse(json);
    } catch {
      continue;
    }
    const control = parseControl(obj);
    if (!control || control.q !== Number(m[2])) continue;
    found.push({ token, q: control.q, control });
  }
  return found.sort((a, b) => a.q - b.q);
}

// ---------------------------------------------------------------------------------------------- in-game chat commands
const PLATFORM_ALIASES = {
  twitch: 'twitch', tw: 'twitch',
  youtube: 'youtube', yt: 'youtube', ytb: 'youtube',
  kick: 'kick', kk: 'kick',
  tiktok: 'tiktok', tt: 'tiktok', tik: 'tiktok',
};

/** @param {string} word @returns {string | null} */
export function platformFromWord(word) {
  return PLATFORM_ALIASES[/** @type {'tw'} */ (String(word).toLowerCase())] ?? null;
}

/**
 * Parses "!tysc ..." / "!stream ..." typed in the Minecraft chat (received through the PlayerMessage event).
 * @param {unknown} message
 * @returns {null | {ok:true, control:any} | {ok:false, args:string[]}} null = not a Bridge command
 */
export function parseChatCommand(message) {
  const m = /^\s*!(?:tysc|stream)(?:\s+(.*))?$/is.exec(typeof message === 'string' ? message : '');
  if (!m) return null;
  const rest = (m[1] ?? '').trim();
  const words = rest.split(/\s+/).filter(Boolean);
  const first = (words[0] ?? 'status').toLowerCase();
  const bad = () => ({ ok: /** @type {const} */ (false), args: [field(first, 20)] });
  if (first === 'status' || first === 'hello') return { ok: true, control: { q: 0, a: 'hello' } };
  if (first === 'start' || first === 'stop') {
    const names = [];
    for (const w of words.slice(1)) {
      const p = platformFromWord(w);
      if (!p) return bad();
      if (!names.includes(p)) names.push(p);
    }
    return { ok: true, control: { q: 0, a: first, platforms: names.length ? names : null } };
  }
  if (first === 'test') {
    return { ok: true, control: { q: 0, a: 'test', text: field(words.slice(1).join(' '), 200) } };
  }
  if (first === 'enable' || first === 'disable') {
    const p = platformFromWord(words[1] ?? '');
    if (!p) return bad();
    const flag = (words[2] ?? 'on').toLowerCase();
    if (!['on', 'off', 'true', 'false', '1', '0'].includes(flag)) return bad();
    const enabled = first === 'enable' && ['on', 'true', '1'].includes(flag);
    return { ok: true, control: { q: 0, a: 'set', platform: p, enabled } };
  }
  const platform = platformFromWord(first);
  if (platform) {
    const channel = field(words.slice(1).join(' '), LIMITS.channel);
    if (!channel) return bad();
    return { ok: true, control: { q: 0, a: 'set', platform, enabled: true, channel } };
  }
  return bad();
}
