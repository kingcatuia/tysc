// YouTube live chat connector.
//
// Unofficial: it uses the same public "InnerTube" endpoints the YouTube web player uses (no API key, no login). That also means
// YouTube can change or block them at any time; the Bridge then shows an error state instead of pretending to work.
// Port of the connector of the Java mod "Take Your Stream Chat" (ijustseen). Bedrock port: King Cat Uia. MIT, see NOTICE.
//
// Flow: input (@handle | channel URL / id | watch / live / youtu.be URL | 11 character video id)
//   -> video id (handles: GET /@handle/live)  -> POST /youtubei/v1/player  -> liveChatId, or the chat continuation of the watch page
//   -> POST /youtubei/v1/live_chat/get_live_chat every 2-8 s. The first answer is the backlog and is consumed silently.
import { HttpClient } from '../http.js';
import { ChatError, classifyError, PlatformClient } from './base.js';
import { uclass } from '../unicode.js';

export const INNERTUBE_CLIENT_VERSION = '2.20250201.00.00';
export const CONSENT_COOKIES = { CONSENT: 'YES+cb.20240101-17-p0.en+FX+678', SOCS: 'CAI' };
export const MAX_SEEN_IDS = 5000;
export const POLL_MIN_MS = 2000;
export const POLL_MAX_MS = 8000;
export const POLL_DEFAULT_MS = 3000;
export const SPREAD_TOTAL_MS = 4000;
export const SPREAD_GAP_CAP_MS = 10000;
export const MAX_LAG_MS = 10000;

const ID11 = '[A-Za-z0-9_-]{11}';
const BARE_VIDEO_ID = new RegExp(`^${ID11}$`);
const VIDEO_URL = new RegExp(`(?:youtube\\.com/watch\\?.*?v=|youtu\\.be/|youtube\\.com/live/)(${ID11})`, 'i');
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
// = /^[\p{L}\p{N}_.\-·]{1,60}$/u and /^[\p{L}\p{N}_.\-%]{1,80}$/u, also on a Node.js without ICU (the Android app)
const HANDLE = new RegExp(`^[${uclass(['L', 'N'])}_.\\-·]{1,60}$`, 'u');
const LEGACY_NAME = new RegExp(`^[${uclass(['L', 'N'])}_.\\-%]{1,80}$`, 'u');
const TRUE_FLAG = /"(?:isLiveNow|isLiveContent|isLive|isLiveBroadcast)"\s*:\s*true/;
const FALSE_FLAG = /"(?:isLiveNow|isLiveContent|isLive|isLiveBroadcast)"\s*:\s*false/;
const UPCOMING = /"isUpcoming"\s*:\s*true/;
const CHAT_ID = /"liveChatId"\s*:\s*"([^"]+)"/;
const CHAT_RENDERER = /"liveChatRenderer"\s*:\s*\{/;
const REPLAY = /"isReplay"\s*:\s*true/;
const RELOAD = /"reloadContinuationData"\s*:\s*\{\s*"continuation"\s*:\s*"([^"]+)"/;
const CURRENT_VIDEO = new RegExp(`"currentVideoEndpoint"\\s*:\\s*\\{[^}]*"videoId"\\s*:\\s*"(${ID11})"`);
const LIVE_VIDEO = new RegExp(`"isLiveNow"\\s*:\\s*true[\\s\\S]{0,1200}?"videoId"\\s*:\\s*"(${ID11})"`);
const ANY_VIDEO = new RegExp(`"videoId"\\s*:\\s*"(${ID11})"`);
const WATCH_URL_ID = new RegExp(`/watch\\?(?:[^#]*&)?v=(${ID11})`);
const CONTINUATION_KEYS = ['timedContinuationData', 'invalidationContinuationData'];

/** @param {RegExp} re @param {string} text */
function firstMatch(re, text) {
  const m = re.exec(text);
  return m ? m[1] : null;
}

/**
 * What the user typed in the YouTube box.
 * @param {unknown} raw
 * @returns {{kind: 'video', videoId: string, label: string} | {kind: 'path', path: string, label: string} | {kind: 'none'|'invalid', label: string}}
 */
export function parseYouTubeSource(raw) {
  const input = String(raw ?? '').trim();
  if (!input) return { kind: 'none', label: '' };
  const url = VIDEO_URL.exec(input);
  if (url) return { kind: 'video', videoId: url[1], label: url[1] };
  if (BARE_VIDEO_ID.test(input)) return { kind: 'video', videoId: input, label: input };
  if (CHANNEL_ID.test(input)) return { kind: 'path', path: `/channel/${input}`, label: input };
  const rest = input.replace(/^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\//i, '').split(/[?#]/)[0];
  const seg = rest.split('/').filter(Boolean);
  if (seg[0] === 'channel' && CHANNEL_ID.test(seg[1] ?? '')) return { kind: 'path', path: `/channel/${seg[1]}`, label: seg[1] };
  if ((seg[0] === 'c' || seg[0] === 'user') && seg[1] && LEGACY_NAME.test(seg[1])) {
    return { kind: 'path', path: `/${seg[0]}/${seg[1]}`, label: seg[1] };
  }
  let handle = seg[0] ?? '';
  if (handle.startsWith('@')) handle = handle.slice(1);
  try {
    handle = decodeURIComponent(handle);
  } catch {
    /* keep as typed */
  }
  if (HANDLE.test(handle)) return { kind: 'path', path: `/@${encodeURIComponent(handle)}`, label: '@' + handle };
  return { kind: 'invalid', label: input.slice(0, 40) };
}

/** True when the player response says that the broadcast is running right now. @param {string} playerResponse */
export function isLiveBroadcast(playerResponse) {
  if (UPCOMING.test(playerResponse)) return false;
  if (FALSE_FLAG.test(playerResponse)) return false;
  return TRUE_FLAG.test(playerResponse);
}

/** @param {string} html */
export function htmlIndicatesLive(html) {
  return TRUE_FLAG.test(html) || html.includes('BADGE_STYLE_TYPE_LIVE_NOW') || html.includes('"style":"LIVE"');
}

/** Video id of the live stream on a channel's /live page. @param {string} html @param {string} [finalUrl] */
export function extractLiveVideoId(html, finalUrl = '') {
  return (
    firstMatch(WATCH_URL_ID, finalUrl) ??
    firstMatch(CURRENT_VIDEO, html) ??
    firstMatch(LIVE_VIDEO, html) ??
    firstMatch(ANY_VIDEO, html)
  );
}

/** Chat continuation embedded in a watch page; null for replays and pages without chat. @param {string} html */
export function continuationFromWatchPage(html) {
  const m = CHAT_RENDERER.exec(html);
  if (!m) return null;
  const chunk = html.slice(m.index, m.index + 12000);
  if (REPLAY.test(chunk)) return null;
  return firstMatch(RELOAD, chunk);
}

/** @param {any} emoji */
function bestImageUrl(emoji) {
  const thumbs = emoji?.image?.thumbnails;
  if (!Array.isArray(thumbs)) return null;
  let best = null;
  let bestWidth = -1;
  for (const th of thumbs) {
    if (!th || typeof th.url !== 'string') continue;
    let url = th.url.trim();
    if (url.startsWith('//')) url = 'https:' + url;
    if (!/^https:\/\//i.test(url)) continue;
    if (url.toLowerCase().split('?')[0].endsWith('.svg')) continue;
    const w = Number(th.width) || 0;
    if (w >= bestWidth) {
      bestWidth = w;
      best = url;
    }
  }
  return best;
}

/** A normal Unicode emoji: YouTube sends it as emoji run whose id is the character itself. @param {any} emoji */
function unicodeEmoji(emoji) {
  const id = emoji?.emojiId;
  if (emoji?.isCustomEmoji === true || typeof id !== 'string' || id.length === 0 || id.length > 16 || id.includes('/')) return null;
  // eslint-disable-next-line no-control-regex
  return /[^\x00-\x7f]/.test(id) ? id : null;
}

/** @param {any} run @param {any} emoji */
function emojiLabel(run, emoji) {
  if (typeof run.text === 'string' && run.text) return run.text;
  const sc = Array.isArray(emoji.shortcuts) ? emoji.shortcuts[0] : null;
  if (typeof sc === 'string' && sc.trim()) return sc.trim();
  const id = emoji.emojiId;
  if (typeof id === 'string' && id.trim() && !id.includes('/')) return `:${id.trim()}:`;
  const acc = emoji?.image?.accessibility?.accessibilityData?.label;
  if (typeof acc === 'string' && acc.trim()) return `:${acc.trim().replace(/\s+/g, '_')}:`;
  return ':emoji:';
}

/**
 * Message text with custom emoji replaced by their ":shortcut:" and reported as emote ranges (inclusive UTF-16 indexes).
 * @param {any} renderer liveChatTextMessageRenderer
 * @returns {{text: string, emotes: Array<{start: number, end: number}>, urls: Record<string, string>}}
 */
export function parseMessageRuns(renderer) {
  const m = renderer?.message;
  if (!m || typeof m !== 'object') return { text: '', emotes: [], urls: {} };
  if (typeof m.simpleText === 'string') return { text: m.simpleText, emotes: [], urls: {} };
  const runs = Array.isArray(m.runs) ? m.runs.slice(0, 300) : [];
  let text = '';
  /** @type {Array<{start: number, end: number}>} */
  const emotes = [];
  /** @type {Record<string, string>} */
  const urls = {};
  for (const run of runs) {
    if (!run || typeof run !== 'object') continue;
    const emoji = run.emoji;
    if (emoji && typeof emoji === 'object') {
      const uni = unicodeEmoji(emoji);
      if (uni !== null) {
        text += uni;
        continue;
      }
      const label = emojiLabel(run, emoji);
      const url = bestImageUrl(emoji);
      const start = text.length;
      text += label;
      if (url && emotes.length < 8) {
        emotes.push({ start, end: text.length - 1 });
        urls[label] = url;
      }
    } else if (typeof run.text === 'string') text += run.text;
  }
  return { text, emotes, urls };
}

/** @param {any} badges authorBadges */
export function rolesFromBadges(badges) {
  const roles = { broadcaster: false, moderator: false, subscriber: false };
  if (!Array.isArray(badges)) return roles;
  for (const b of badges) {
    const r = b?.liveChatAuthorBadgeRenderer ?? b;
    if (!r || typeof r !== 'object') continue;
    const icon = typeof r.icon?.iconType === 'string' ? r.icon.iconType : '';
    const tip = typeof r.tooltip === 'string' ? r.tooltip : '';
    const hay = `${icon} ${tip}`.toLowerCase();
    if (hay.includes('owner')) roles.broadcaster = true;
    if (hay.includes('moderator')) roles.moderator = true;
    if (hay.includes('member')) roles.subscriber = true;
  }
  return roles;
}

/**
 * Walks a get_live_chat answer (document order) and returns its text messages and the next continuation.
 * @param {any} root
 * @returns {{items: Array<{id: string, renderer: any}>, next: null | {continuation: string, timeoutMs: number | null}}}
 */
export function collectChat(root) {
  /** @type {Array<{id: string, renderer: any}>} */
  const items = [];
  /** @type {null | {continuation: string, timeoutMs: number | null}} */
  let next = null;
  /** @type {any[]} */
  const stack = [root];
  let guard = 0;
  while (stack.length > 0 && guard++ < 300000) {
    const v = stack.pop();
    if (Array.isArray(v)) {
      for (let i = v.length - 1; i >= 0; i--) if (v[i] && typeof v[i] === 'object') stack.push(v[i]);
      continue;
    }
    if (!v || typeof v !== 'object') continue;
    const r = v.liveChatTextMessageRenderer;
    if (r && typeof r === 'object') items.push({ id: typeof r.id === 'string' ? r.id : '', renderer: r });
    if (!next) {
      for (const key of CONTINUATION_KEYS) {
        const c = v[key];
        if (c && typeof c === 'object' && typeof c.continuation === 'string' && c.continuation) {
          const t = Number(c.timeoutMs);
          next = { continuation: c.continuation, timeoutMs: Number.isFinite(t) && t > 0 ? t : null };
          break;
        }
      }
    }
    const keys = Object.keys(v);
    for (let i = keys.length - 1; i >= 0; i--) {
      const child = v[keys[i]];
      if (child && typeof child === 'object') stack.push(child);
    }
  }
  return { items, next };
}

/**
 * Bridge event of one renderer (null when it has no text).
 * @param {any} r liveChatTextMessageRenderer
 * @param {number} now
 */
export function toMessage(r, now) {
  const parsed = parseMessageRuns(r);
  if (!parsed.text.trim()) return null;
  const rawName = typeof r.authorName?.simpleText === 'string' ? r.authorName.simpleText : '';
  const name = rawName.replace(/^@/, '');
  const channelId = typeof r.authorExternalChannelId === 'string' ? r.authorExternalChannelId : '';
  const usec = Number(r.timestampUsec);
  const srcTs = Number.isFinite(usec) && usec > 0 ? Math.floor(usec / 1000) : null;
  const ts = srcTs !== null && Math.abs(srcTs - now) < 86400000 ? srcTs : now;
  return {
    srcTs,
    evt: {
      kind: 'chat',
      id: typeof r.id === 'string' ? r.id : '',
      login: channelId || name,
      name: name || 'Viewer',
      text: parsed.text,
      color: null,
      roles: rolesFromBadges(r.authorBadges),
      emotes: parsed.emotes,
      emoteUrls: parsed.urls,
      action: false,
      ts,
    },
  };
}

/**
 * Delays (ms after the poll) that spread a batch of messages over time so that the game does not receive them in one burst.
 * Uses the messages' own timestamps when they are usable (gap cap 10 s, whole batch <= totalMs), otherwise an even spread.
 * @param {Array<{tsMs: number | null}>} items
 * @param {number} [totalMs]
 * @param {number} [gapCapMs]
 */
export function spreadDelays(items, totalMs = SPREAD_TOTAL_MS, gapCapMs = SPREAD_GAP_CAP_MS) {
  const n = items.length;
  if (n <= 1) return items.map(() => 0);
  if (items.every((i) => i.tsMs !== null && Number.isFinite(i.tsMs))) {
    const offsets = [0];
    for (let i = 1; i < n; i++) {
      const gap = Math.min(gapCapMs, Math.max(0, /** @type {number} */ (items[i].tsMs) - /** @type {number} */ (items[i - 1].tsMs)));
      offsets.push(offsets[i - 1] + gap);
    }
    const span = offsets[n - 1];
    if (span >= (n - 1) * 60) {
      const scale = span > totalMs ? totalMs / span : 1;
      return offsets.map((o) => Math.round(o * scale));
    }
  }
  const step = Math.min(250, totalMs / n);
  return items.map((_, i) => Math.round(i * step));
}

export class YouTubeClient extends PlatformClient {
  /**
   * @param {{channel: string, baseUrl?: string, pollMs?: number, retryMs?: number, spreadMs?: number, requestTimeoutMs?: number}} options
   * @param {ConstructorParameters<typeof PlatformClient>[2]} [deps]
   */
  constructor(options, deps) {
    super('youtube', options, deps);
    this.base = String(options.baseUrl ?? 'https://www.youtube.com').replace(/\/+$/, '');
    this.src = parseYouTubeSource(options.channel);
    this.http = deps?.http ?? new HttpClient({ timeoutMs: options.requestTimeoutMs ?? 15000 });
    const domain = new URL(this.base).hostname.replace(/^www\./, '');
    for (const [k, v] of Object.entries(CONSENT_COOKIES)) this.http.jar.set(k, v, domain);
    /** Messages waiting for their (spread) emit time, always in order. @type {Array<{due: number, evt: any}>} */
    this.queue = [];
    this.lastDue = 0;
    /** @type {ReturnType<typeof setTimeout> | null} */
    this.pumpTimer = null;
    this.resetSession();
  }

  resetSession() {
    /** @type {string | null} */
    this.videoId = null;
    /** @type {string | null} */
    this.liveChatId = null;
    /** @type {string | null} */
    this.continuation = null;
    /** @type {Set<string>} */
    this.seen = new Set();
    this.backlogDone = false;
    this.emptyPolls = 0;
    this.pollDelay = POLL_DEFAULT_MS;
  }

  onStop() {
    this.queue = [];
    this.lastDue = 0;
    this.pumpTimer = null;
    this.resetSession();
  }

  async run() {
    this.label = this.src.label;
    this.resetSession();
    if (this.src.kind === 'none' || this.src.kind === 'invalid') {
      this.fail('bad_config', 'invalid YouTube channel or video');
      return;
    }
    this.setStatus('connecting', { label: this.label });
    void this.loop(this.generation);
  }

  /** @param {number} gen */
  async loop(gen) {
    while (this.alive(gen)) {
      let wait = this.pollDelay;
      try {
        if (!this.liveChatId && !this.continuation) {
          this.setStatus('connecting', { label: this.label });
          await this.resolve(gen);
          if (!this.alive(gen)) return;
        }
        await this.poll(gen);
        wait = this.pollDelay;
      } catch (e) {
        if (!this.alive(gen)) return;
        const info = classifyError(e);
        this.resetSession();
        this.setStatus(info.state, { code: info.code, detail: info.detail });
        if (info.code === 'bad_config') return;
        wait = this.options.retryMs ?? 10000;
      }
      if (!this.alive(gen)) return;
      await this.pause(wait);
    }
  }

  /**
   * One HTTP request (GET page / POST InnerTube JSON). Aborted by stop().
   * @param {string} path @param {{json?: unknown, referer?: string}} [o]
   */
  async fetch(path, o = {}) {
    const ac = this.newAbort();
    try {
      /** @type {Record<string, string>} */
      const headers = { 'accept-language': 'en-US,en;q=0.9' };
      if (o.referer) headers.referer = this.base + o.referer;
      if (o.json !== undefined) {
        headers.origin = this.base;
        headers['x-youtube-client-name'] = '1';
        headers['x-youtube-client-version'] = INNERTUBE_CLIENT_VERSION;
      }
      const res = await this.http.request(this.base + path, { method: o.json !== undefined ? 'POST' : 'GET', headers, json: o.json, signal: ac.signal });
      if (/^https?:\/\/consent\./i.test(res.url)) throw new ChatError('blocked', 'error', 'consent page');
      if (res.ok) return res;
      if (res.status === 404) throw new ChatError('user_not_found', 'error', 'HTTP 404');
      if (res.status === 403 || res.status === 429) throw new ChatError('blocked', 'error', `HTTP ${res.status}`);
      throw new ChatError('network', 'error', `HTTP ${res.status}`);
    } finally {
      this.doneAbort(ac);
    }
  }

  /** @param {string} path @param {Record<string, unknown>} extra @param {string} referer */
  api(path, extra, referer) {
    const context = { client: { clientName: 'WEB', clientVersion: INNERTUBE_CLIENT_VERSION, hl: 'en', gl: 'US' } };
    return this.fetch(path, { json: { context, ...extra }, referer });
  }

  offlineError() {
    return this.src.kind === 'video'
      ? new ChatError('not_live', 'offline', 'stream is not live')
      : new ChatError('no_live_room', 'offline', 'no live stream on this channel');
  }

  /** @param {number} _gen */
  async resolve(_gen) {
    let videoId = this.src.kind === 'video' ? this.src.videoId : null;
    if (!videoId) {
      const path = /** @type {{path: string}} */ (this.src).path;
      const page = await this.fetch(`${path}/live`, { referer: '/' });
      if (!htmlIndicatesLive(page.text)) throw this.offlineError();
      videoId = extractLiveVideoId(page.text, page.url);
      if (!videoId) throw this.offlineError();
    }
    this.videoId = videoId;
    const watch = `/watch?v=${videoId}`;
    const player = await this.api('/youtubei/v1/player?prettyPrint=false', { videoId }, watch);
    const live = isLiveBroadcast(player.text);
    const chatId = firstMatch(CHAT_ID, player.text);
    if (chatId) {
      this.liveChatId = chatId;
      this.continuation = null;
      return;
    }
    const html = await this.fetch(watch, { referer: '/' });
    const cont = continuationFromWatchPage(html.text);
    if (cont) {
      this.liveChatId = null;
      this.continuation = cont;
      return;
    }
    if (!live) throw this.offlineError();
    throw new ChatError('no_live_chat', 'error', 'live chat not available');
  }

  /** @param {number} gen */
  async poll(gen) {
    const extra = this.continuation ? { continuation: this.continuation } : { activeLiveChatId: this.liveChatId };
    const res = await this.api('/youtubei/v1/live_chat/get_live_chat?prettyPrint=false', extra, `/watch?v=${this.videoId}`);
    if (!this.alive(gen)) return;
    const found = collectChat(res.json());
    const deliver = this.backlogDone;
    /** @type {Array<NonNullable<ReturnType<typeof toMessage>>>} */
    const batch = [];
    for (const { id, renderer } of found.items) {
      if (id) {
        if (this.seen.has(id)) continue;
        this.seen.add(id);
        if (this.seen.size > MAX_SEEN_IDS) {
          this.seen.clear();
          this.seen.add(id);
        }
      }
      if (!deliver) continue;
      const msg = toMessage(renderer, this.now());
      if (msg) batch.push(msg);
    }
    this.backlogDone = true;
    if (found.next) {
      this.continuation = found.next.continuation;
      this.emptyPolls = 0;
      const wanted = this.options.pollMs ?? found.next.timeoutMs ?? POLL_DEFAULT_MS;
      this.pollDelay = this.options.pollMs !== undefined ? wanted : Math.min(POLL_MAX_MS, Math.max(POLL_MIN_MS, wanted));
    } else if (++this.emptyPolls >= 2) {
      // no continuation twice in a row: the broadcast has ended (or YouTube closed the chat) -> look the stream up again
      throw this.offlineError();
    }
    this.setStatus('connected', { label: this.label });
    this.schedule(batch);
  }

  /**
   * Queues a batch so that it is emitted spread over time, in order, even when a new poll arrives before the previous batch is done.
   * @param {Array<NonNullable<ReturnType<typeof toMessage>>>} batch
   */
  schedule(batch) {
    if (batch.length === 0) return;
    const now = this.now();
    const delays = spreadDelays(
      batch.map((b) => ({ tsMs: b.srcTs })),
      this.options.spreadMs ?? SPREAD_TOTAL_MS,
    );
    const maxLag = Math.max(this.options.spreadMs ?? SPREAD_TOTAL_MS, MAX_LAG_MS);
    batch.forEach((b, i) => {
      const due = Math.min(Math.max(now + delays[i], this.lastDue), now + maxLag);
      this.lastDue = due;
      this.queue.push({ due, evt: b.evt });
    });
    this.pump();
  }

  /** Emits everything that is due and arms one timer for the next item. */
  pump() {
    if (this.pumpTimer) {
      this.cancel(this.pumpTimer);
      this.pumpTimer = null;
    }
    const now = this.now();
    while (this.queue.length > 0 && this.queue[0].due <= now) {
      const item = /** @type {{due: number, evt: any}} */ (this.queue.shift());
      this.emitMessage(item.evt);
    }
    if (this.queue.length > 0) {
      this.pumpTimer = this.later(() => {
        this.pumpTimer = null;
        this.pump();
      }, Math.max(1, this.queue[0].due - now));
    }
  }
}
