// Tiny HTTP helper on top of the global fetch (Node 18+): timeout, manual redirects, cookie jar, size limit.
// Used by the YouTube / Kick / TikTok connectors and by the 7TV emote lookup. Never leaves a request or timer dangling.

export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class HttpError extends Error {
  /** @param {'timeout'|'network'|'size'|'redirect'|'parse'|'aborted'} kind @param {string} message @param {number} [status] */
  constructor(kind, message, status = 0) {
    super(message);
    this.name = 'HttpError';
    this.kind = kind;
    this.status = status;
  }
}

/** Splits a folded "Set-Cookie" header. @param {string | null} v */
function splitSetCookie(v) {
  return v ? v.split(/,(?=\s*[^;,=\s]+=)/) : [];
}

export class CookieJar {
  constructor() {
    /** @type {Map<string, {name:string, value:string, domain:string, hostOnly:boolean, path:string, expires:number, secure:boolean}>} */
    this.map = new Map();
  }

  /** @param {string} url @param {string[]} headers raw Set-Cookie values @param {number} [now] */
  store(url, headers, now = Date.now()) {
    const u = new URL(url);
    for (const h of headers) {
      const parts = h.split(';');
      const first = parts.shift() ?? '';
      const eq = first.indexOf('=');
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      let domain = u.hostname.toLowerCase();
      let hostOnly = true;
      let path = '/';
      let expires = Infinity;
      let secure = false;
      for (const attr of parts) {
        const i = attr.indexOf('=');
        const k = (i < 0 ? attr : attr.slice(0, i)).trim().toLowerCase();
        const v = i < 0 ? '' : attr.slice(i + 1).trim();
        if (k === 'domain' && v) {
          domain = v.replace(/^\./, '').toLowerCase();
          hostOnly = false;
        } else if (k === 'path' && v.startsWith('/')) path = v;
        else if (k === 'max-age' && /^-?\d+$/.test(v)) expires = now + Number(v) * 1000;
        else if (k === 'expires' && expires === Infinity) {
          const t = Date.parse(v);
          if (Number.isFinite(t)) expires = t;
        } else if (k === 'secure') secure = true;
      }
      const key = `${domain}|${path}|${name}`;
      if (expires <= now || value === '') this.map.delete(key);
      else this.map.set(key, { name, value, domain, hostOnly, path, expires, secure });
    }
  }

  /** Cookie header value for a URL ('' when none). @param {string} url @param {number} [now] */
  header(url, now = Date.now()) {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    const out = [];
    for (const [key, c] of this.map) {
      if (c.expires <= now) {
        this.map.delete(key);
        continue;
      }
      const hostOk = c.hostOnly ? host === c.domain : host === c.domain || host.endsWith('.' + c.domain);
      if (!hostOk || !u.pathname.startsWith(c.path)) continue;
      if (c.secure && u.protocol !== 'https:') continue;
      out.push(`${c.name}=${c.value}`);
    }
    return out.join('; ');
  }

  /** @param {string} name @param {string} [host] */
  get(name, host) {
    for (const c of this.map.values()) {
      if (c.name === name && (!host || host === c.domain || host.endsWith('.' + c.domain))) return c.value;
    }
    return undefined;
  }

  /** @param {string} name @param {string} value @param {string} domain */
  set(name, value, domain) {
    this.map.set(`${domain}|/|${name}`, { name, value, domain, hostOnly: false, path: '/', expires: Infinity, secure: false });
  }
}

/**
 * @typedef {{status:number, ok:boolean, url:string, headers:Headers, text:string, json:() => any}} HttpResult
 */

export class HttpClient {
  /**
   * @param {{fetchImpl?: typeof fetch, userAgent?: string, timeoutMs?: number, jar?: CookieJar, headers?: Record<string,string>, maxBytes?: number}} [opts]
   */
  constructor(opts = {}) {
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
    this.userAgent = opts.userAgent ?? DEFAULT_UA;
    this.timeoutMs = opts.timeoutMs ?? 15000;
    this.jar = opts.jar ?? new CookieJar();
    this.headers = opts.headers ?? {};
    this.maxBytes = opts.maxBytes ?? 8 * 1024 * 1024;
  }

  /**
   * @param {string} url
   * @param {{method?:string, headers?:Record<string,string>, body?:string, json?:unknown, timeoutMs?:number, signal?:AbortSignal, maxRedirects?:number, maxBytes?:number}} [opts]
   * @returns {Promise<HttpResult>}
   */
  async request(url, opts = {}) {
    const ac = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      ac.abort();
    }, opts.timeoutMs ?? this.timeoutMs);
    const onAbort = () => ac.abort();
    if (opts.signal) {
      if (opts.signal.aborted) ac.abort();
      else opts.signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      let method = (opts.method ?? 'GET').toUpperCase();
      let body = opts.json !== undefined ? JSON.stringify(opts.json) : opts.body;
      let current = url;
      for (let hop = 0; hop <= (opts.maxRedirects ?? 5); hop++) {
        /** @type {Record<string,string>} */
        const headers = { 'user-agent': this.userAgent, accept: '*/*', ...lower(this.headers), ...lower(opts.headers ?? {}) };
        if (opts.json !== undefined && body !== undefined && !headers['content-type']) headers['content-type'] = 'application/json';
        const cookie = this.jar.header(current);
        if (cookie && !headers.cookie) headers.cookie = cookie;
        const res = await this.fetchImpl(current, { method, headers, body, redirect: 'manual', signal: ac.signal });
        const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : splitSetCookie(res.headers.get('set-cookie'));
        if (setCookies.length) this.jar.store(current, setCookies);
        const loc = res.headers.get('location');
        if (res.status >= 300 && res.status < 400 && loc) {
          await res.arrayBuffer().catch(() => undefined);
          current = new URL(loc, current).toString();
          if (res.status !== 307 && res.status !== 308) {
            method = 'GET';
            body = undefined;
          }
          continue;
        }
        const buf = await res.arrayBuffer();
        if (buf.byteLength > (opts.maxBytes ?? this.maxBytes)) throw new HttpError('size', 'response too large', res.status);
        const text = Buffer.from(buf).toString('utf8');
        return {
          status: res.status,
          ok: res.status >= 200 && res.status < 300,
          url: current,
          headers: res.headers,
          text,
          json() {
            try {
              return JSON.parse(text);
            } catch {
              throw new HttpError('parse', 'invalid JSON', res.status);
            }
          },
        };
      }
      throw new HttpError('redirect', 'too many redirects');
    } catch (e) {
      if (e instanceof HttpError) throw e;
      if (timedOut) throw new HttpError('timeout', 'request timed out');
      if (opts.signal?.aborted) throw new HttpError('aborted', 'aborted');
      const cause = /** @type {any} */ (e)?.cause;
      throw new HttpError('network', String(cause?.code || cause?.message || /** @type {any} */ (e)?.message || e));
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }
}

/** @param {Record<string,string>} h */
function lower(h) {
  /** @type {Record<string,string>} */
  const o = {};
  for (const k of Object.keys(h)) o[k.toLowerCase()] = h[k];
  return o;
}
