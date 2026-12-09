// Dashboard server: static single-file page + small JSON API + Server-Sent Events (docs/ARCHITECTURE.md section 5.4).
// Binds to 127.0.0.1 by default. With --lan it listens on all interfaces and then REQUIRES a token.
// All POST endpoints need the header `X-TYSC: 1`, a JSON content type and a same-origin Origin (anti-CSRF).
import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { lanAddresses } from './netinfo.js';

const MAX_BODY = 16 * 1024;
const MAX_SSE = 10;
const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: https:',
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** @param {string} a @param {string} b */
function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** @param {string | undefined} header @param {string} name */
function cookie(header, name) {
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

export function newToken() {
  return randomBytes(9).toString('base64url');
}

export class WebServer {
  /**
   * @param {{
   *   hub: import('./hub.js').Hub, minecraft: import('./minecraft.js').MinecraftServer, logger: import('./log.js').Logger,
   *   html: string, version: string, token?: string, lan?: boolean, now?: () => number,
   * }} opts
   */
  constructor(opts) {
    this.hub = opts.hub;
    this.mc = opts.minecraft;
    this.logger = opts.logger;
    this.html = opts.html;
    this.version = opts.version;
    this.token = opts.token ?? '';
    this.lan = !!opts.lan;
    this.now = opts.now ?? Date.now;
    /** @type {http.Server | null} */
    this.server = null;
    this.port = 0;
    /** @type {Set<http.ServerResponse>} */
    this.clients = new Set();
    this.tick = null;
    this.stateTimer = null;
    /** @type {Set<import('node:net').Socket>} */
    this.sockets = new Set();
    this.hooks = [];
  }

  /** Composite state sent to the dashboard (never contains the token). */
  getState() {
    const cfg = this.hub.config;
    const mc = this.mc.getState();
    const port = mc.port || cfg.minecraft.port;
    return {
      app: { version: this.version, lang: cfg.lang, lan: this.lan, auth: !!this.token },
      minecraft: {
        ...mc,
        commands: lanAddresses().map((ip) => `/connect ws://${ip}:${port}`),
        localCommand: `/connect ws://127.0.0.1:${port}`,
      },
      platforms: this.hub.snapshot().platforms,
      config: {
        lang: cfg.lang,
        autostart: cfg.autostart,
        minecraft: { port: cfg.minecraft.port, maxChars: cfg.minecraft.maxChars, maxPerSecond: cfg.minecraft.maxPerSecond, controlPoll: cfg.minecraft.controlPoll },
      },
      logs: this.logger.entries().slice(-100),
      now: this.now(),
    };
  }

  /** @param {string} event @param {unknown} data */
  broadcast(event, data) {
    if (this.clients.size === 0) return;
    const chunk = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of this.clients) {
      try {
        res.write(chunk);
      } catch {
        this.clients.delete(res);
      }
    }
  }

  pushStateSoon() {
    if (this.stateTimer || this.clients.size === 0) return;
    this.stateTimer = setTimeout(() => {
      this.stateTimer = null;
      this.broadcast('state', this.getState());
    }, 150);
  }

  /** @returns {Promise<{host: string, port: number}>} */
  start(where = /** @type {{host?: string, port?: number}} */ ({})) {
    const host = where.host ?? (this.lan ? '0.0.0.0' : '127.0.0.1');
    const port = where.port ?? 8787;
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        this.logger.debug('web', 'handler: ' + (e instanceof Error ? e.message : e));
        if (!res.headersSent) this.json(res, 500, { ok: false, error: 'server_error' });
        else res.end();
      });
    });
    server.on('connection', (s) => {
      this.sockets.add(s);
      s.on('close', () => this.sockets.delete(s));
    });
    this.hooks = [
      [this.hub, 'status', () => this.pushStateSoon()],
      [this.hub, 'config', () => this.pushStateSoon()],
      [this.mc, 'change', () => this.pushStateSoon()],
      [this.hub, 'message', (/** @type {{view: unknown}} */ m) => this.broadcast('message', m.view)],
      [this.logger, 'log', (/** @type {unknown} */ e) => this.broadcast('log', e)],
    ];
    for (const [em, ev, fn] of /** @type {any[]} */ (this.hooks)) em.on(ev, fn);
    return new Promise((resolve, reject) => {
      const onError = (/** @type {Error} */ e) => reject(e);
      server.once('error', onError);
      server.listen(port, host, () => {
        server.off('error', onError);
        this.server = server;
        this.port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
        resolve({ host, port: this.port });
      });
    });
  }

  /** @returns {Promise<void>} */
  async stop() {
    for (const [em, ev, fn] of /** @type {any[]} */ (this.hooks)) em.off(ev, fn);
    this.hooks = [];
    if (this.tick) clearInterval(this.tick);
    this.tick = null;
    if (this.stateTimer) clearTimeout(this.stateTimer);
    this.stateTimer = null;
    for (const res of this.clients) res.end();
    this.clients.clear();
    const server = this.server;
    this.server = null;
    for (const s of this.sockets) s.destroy();
    if (server) await new Promise((r) => server.close(() => r(undefined)));
  }

  // -------------------------------------------------------------------------------------------- requests
  /** @param {http.ServerResponse} res @param {number} status @param {unknown} body */
  json(res, status, body) {
    const text = JSON.stringify(body);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    res.end(text);
  }

  /** @param {http.IncomingMessage} req */
  hostAllowed(req) {
    if (this.lan) return true; // protected by the token instead
    const host = String(req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  }

  /** @param {http.IncomingMessage} req @param {URL} url */
  authorised(req, url) {
    if (!this.token) return true;
    const given = url.searchParams.get('token') ?? String(req.headers['x-tysc-token'] ?? '') ?? '';
    if (given && safeEqual(given, this.token)) return true;
    const c = cookie(req.headers.cookie, 'tysc_token');
    return !!c && safeEqual(c, this.token);
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  async handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!this.hostAllowed(req)) return this.json(res, 403, { ok: false, error: 'bad_host' });
    if (!this.authorised(req, url)) {
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        return void res.end('Token required. Open the address printed by the Bridge (it contains ?token=...).\nCần mã truy cập: hãy mở đúng địa chỉ mà Bridge đã in ra (có ?token=...).');
      }
      return this.json(res, 401, { ok: false, error: 'unauthorized' });
    }
    const method = req.method ?? 'GET';

    if (method === 'GET' && url.pathname === '/') {
      /** @type {Record<string, string>} */
      const headers = {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': CSP,
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'x-frame-options': 'DENY',
      };
      if (this.token && url.searchParams.get('token')) {
        headers['set-cookie'] = `tysc_token=${this.token}; Path=/; HttpOnly; SameSite=Strict`;
      }
      res.writeHead(200, headers);
      return void res.end(this.html);
    }
    if (method === 'GET' && url.pathname === '/favicon.ico') {
      res.writeHead(204);
      return void res.end();
    }
    if (method === 'GET' && url.pathname === '/api/state') return this.json(res, 200, { ok: true, ...this.getState() });
    if (method === 'GET' && url.pathname === '/api/events') return this.sse(req, res);

    if (method === 'POST' && url.pathname.startsWith('/api/')) return this.post(req, res, url.pathname);
    if (url.pathname.startsWith('/api/')) return this.json(res, 405, { ok: false, error: 'method_not_allowed' });
    return this.json(res, 404, { ok: false, error: 'not_found' });
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  sse(req, res) {
    if (this.clients.size >= MAX_SSE) return this.json(res, 429, { ok: false, error: 'too_many_clients' });
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-content-type-options': 'nosniff',
    });
    res.write('retry: 3000\n\n');
    this.clients.add(res);
    res.write(`event: state\ndata: ${JSON.stringify(this.getState())}\n\n`);
    if (!this.tick) {
      this.tick = setInterval(() => {
        this.broadcast('state', this.getState());
      }, 5000);
    }
    req.on('close', () => {
      this.clients.delete(res);
      if (this.clients.size === 0 && this.tick) {
        clearInterval(this.tick);
        this.tick = null;
      }
    });
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res @param {string} path */
  async post(req, res, path) {
    if (req.headers['x-tysc'] !== '1') return this.json(res, 403, { ok: false, error: 'csrf' });
    const origin = req.headers.origin;
    if (origin) {
      let oh = '';
      try {
        oh = new URL(origin).host;
      } catch {
        /* invalid */
      }
      if (oh !== req.headers.host) return this.json(res, 403, { ok: false, error: 'bad_origin' });
    }
    if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
      return this.json(res, 415, { ok: false, error: 'bad_content_type' });
    }
    let raw = '';
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) return this.json(res, 413, { ok: false, error: 'too_large' });
      raw += chunk;
    }
    let body;
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return this.json(res, 400, { ok: false, error: 'bad_json' });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return this.json(res, 400, { ok: false, error: 'bad_json' });

    switch (path) {
      case '/api/config': {
        const patch = pickConfigPatch(body);
        const r = this.hub.applyConfigPatch(patch);
        return this.json(res, 200, { ok: true, restartRequired: r.restartRequired, ...this.getState() });
      }
      case '/api/start': {
        const r = await this.hub.start(Array.isArray(body.platforms) ? body.platforms.map(String) : null);
        return this.json(res, 200, { ok: true, started: r.started, skipped: r.skipped });
      }
      case '/api/stop': {
        const stopped = this.hub.stop(Array.isArray(body.platforms) ? body.platforms.map(String) : null);
        return this.json(res, 200, { ok: true, stopped });
      }
      case '/api/test':
        this.hub.injectTest(typeof body.text === 'string' ? body.text.slice(0, 200) : '');
        return this.json(res, 200, { ok: true });
      default:
        return this.json(res, 404, { ok: false, error: 'not_found' });
    }
  }
}

/** Only these keys may be changed from the browser (never the token, the host or LAN exposure). @param {any} body */
export function pickConfigPatch(body) {
  /** @type {Record<string, any>} */
  const patch = {};
  if (body.lang === 'vi' || body.lang === 'en') patch.lang = body.lang;
  if (typeof body.autostart === 'boolean') patch.autostart = body.autostart;
  if (body.minecraft && typeof body.minecraft === 'object') {
    patch.minecraft = {};
    for (const k of ['port', 'maxChars', 'maxPerSecond', 'controlPoll']) if (k in body.minecraft) patch.minecraft[k] = body.minecraft[k];
  }
  if (body.platforms && typeof body.platforms === 'object') {
    patch.platforms = {};
    for (const p of ['twitch', 'youtube', 'kick', 'tiktok']) {
      const src = body.platforms[p];
      if (!src || typeof src !== 'object') continue;
      patch.platforms[p] = {};
      for (const k of ['enabled', 'channel', 'chatroomId', 'gifts', 'follows']) if (k in src) patch.platforms[p][k] = src[k];
    }
  }
  return patch;
}
