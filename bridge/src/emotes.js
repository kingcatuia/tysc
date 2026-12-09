// Emote helpers. Image URLs are used by the DASHBOARD only (never put on the Minecraft wire).
// Inside Minecraft emote names stay readable text that the add-on tints (docs/ARCHITECTURE.md section 3.3).
// 7TV is the only third-party emote source; lookups are best effort and never fail a chat message.
import { HttpClient } from './http.js';

export const SEVENTV_API = 'https://7tv.io/v3';
export const SEVENTV_CDN = 'https://cdn.7tv.app/emote';

/** @param {string|number} id */
export const twitchEmoteUrl = (id) => `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(String(id))}/static/dark/1.0`;
/** @param {string|number} id */
export const kickEmoteUrl = (id) => `https://files.kick.com/emotes/${encodeURIComponent(String(id))}/fullsize`;
/** @param {string} id */
export const sevenTvUrl = (id, cdn = SEVENTV_CDN) => `${cdn}/${encodeURIComponent(id)}/1x.png`;

const GLOBAL_TTL = 6 * 60 * 60 * 1000;
const CHANNEL_TTL = 30 * 60 * 1000;
const RETRY_AFTER = 60 * 1000;
const MAX_EMOTES_PER_SET = 6000;
const MAX_CHANNELS = 20;

/** @param {any} list @returns {Map<string,string>} */
function toMap(list) {
  const m = new Map();
  if (!Array.isArray(list)) return m;
  for (const e of list.slice(0, MAX_EMOTES_PER_SET)) {
    if (e && typeof e.name === 'string' && typeof e.id === 'string' && e.name && e.id) m.set(e.name, e.id);
  }
  return m;
}

export class SevenTv {
  /**
   * @param {{http?: HttpClient, logger?: any, now?: () => number, api?: string, cdn?: string}} [opts]
   */
  constructor(opts = {}) {
    this.http = opts.http ?? new HttpClient({ timeoutMs: 8000 });
    this.logger = opts.logger;
    this.now = opts.now ?? Date.now;
    this.api = opts.api ?? SEVENTV_API;
    this.cdn = opts.cdn ?? SEVENTV_CDN;
    /** @type {{map: Map<string,string>, at: number, failedAt: number} | null} */
    this.global = null;
    /** @type {Map<string, {map: Map<string,string>, at: number, failedAt: number}>} */
    this.channels = new Map();
    /** @type {Map<string, Promise<void>>} */
    this.pending = new Map();
  }

  /** @param {string} key @param {string} url @param {(json:any) => Map<string,string>} parse @param {(m:Map<string,string>, ok:boolean) => void} store */
  _load(key, url, parse, store) {
    const running = this.pending.get(key);
    if (running) return running;
    const p = (async () => {
      try {
        const res = await this.http.request(url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        store(parse(res.json()), true);
      } catch (e) {
        this.logger?.debug('7tv', `${key}: ${e instanceof Error ? e.message : e}`);
        store(new Map(), false);
      } finally {
        this.pending.delete(key);
      }
    })();
    this.pending.set(key, p);
    return p;
  }

  /** Loads the global set when missing or old. Never throws. */
  ensureGlobal() {
    const g = this.global;
    const now = this.now();
    if (g && (g.failedAt ? now - g.failedAt < RETRY_AFTER : now - g.at < GLOBAL_TTL)) return Promise.resolve();
    return this._load('global', `${this.api}/emote-sets/global`, (j) => toMap(j?.emotes), (map, ok) => {
      this.global = { map, at: ok ? this.now() : 0, failedAt: ok ? 0 : this.now() };
    });
  }

  /** @param {string} roomId Twitch user id of the channel */
  ensureChannel(roomId) {
    if (!/^\d{1,20}$/.test(String(roomId ?? ''))) return Promise.resolve();
    const c = this.channels.get(roomId);
    const now = this.now();
    if (c && (c.failedAt ? now - c.failedAt < RETRY_AFTER : now - c.at < CHANNEL_TTL)) return Promise.resolve();
    return this._load(`ch:${roomId}`, `${this.api}/users/twitch/${encodeURIComponent(roomId)}`, (j) => toMap(j?.emote_set?.emotes), (map, ok) => {
      this.channels.delete(roomId);
      this.channels.set(roomId, { map, at: ok ? this.now() : 0, failedAt: ok ? 0 : this.now() });
      while (this.channels.size > MAX_CHANNELS) this.channels.delete(/** @type {string} */ (this.channels.keys().next().value));
    });
  }

  /** @param {string} word @param {string} [roomId] @returns {string | null} image URL */
  find(word, roomId) {
    const id = (roomId ? this.channels.get(roomId)?.map.get(word) : undefined) ?? this.global?.map.get(word);
    return id ? sevenTvUrl(id, this.cdn) : null;
  }

  /**
   * Finds 7TV emote names among the words of a message that are not already emotes.
   * @param {string} text
   * @param {Array<[number, number]>} taken existing inclusive ranges
   * @param {string} [roomId]
   * @returns {{ranges: Array<[number, number]>, urls: Record<string,string>}}
   */
  annotate(text, taken, roomId) {
    /** @type {Array<[number, number]>} */
    const ranges = [];
    /** @type {Record<string,string>} */
    const urls = {};
    if (!this.global && !(roomId && this.channels.has(roomId))) return { ranges, urls };
    for (const m of text.matchAll(/\S+/g)) {
      const start = m.index ?? 0;
      const end = start + m[0].length - 1;
      if (taken.some(([a, b]) => start <= b && end >= a)) continue;
      const url = this.find(m[0], roomId);
      if (!url) continue;
      ranges.push([start, end]);
      urls[m[0]] = url;
      if (taken.length + ranges.length >= 8) break;
    }
    return { ranges, urls };
  }
}
