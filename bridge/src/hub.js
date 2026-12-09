// Platform manager: starts / stops the connectors, applies configuration changes, de-duplicates, rate limits,
// gates gift / follow events and turns every event into (a) the Minecraft wire payload and (b) a dashboard view.
// The Hub knows nothing about sockets to Minecraft or the dashboard: it only emits events.
//
// Events:  'status'  {platform, state, code, detail, label}
//          'message' {payload, view, kind}      payload = scriptevent JSON (protocol.js), view = enriched copy for the dashboard
//          'config'  config
import { EventEmitter } from 'node:events';
import { applyPatch, channelProblem } from './config.js';
import { t } from './i18n.js';
import { PLATFORMS, PLATFORM_CODE, encodeMessage } from './protocol.js';
import { createClient as defaultFactory } from './platforms/index.js';

const DEDUPE_SIZE = 2000;

export class Hub extends EventEmitter {
  /**
   * @param {{
   *   config: import('./config.js').Config, logger?: any, createClient?: typeof defaultFactory, emotes?: any,
   *   now?: () => number, onConfigChange?: (c: import('./config.js').Config) => void,
   *   clientOptions?: Record<string, Record<string, any>>, rateCapacity?: number, ratePerSecond?: number,
   * }} opts
   */
  constructor(opts) {
    super();
    this.config = opts.config;
    this.logger = opts.logger ?? { error() {}, warn() {}, info() {}, debug() {} };
    this.createClient = opts.createClient ?? defaultFactory;
    this.emotes = opts.emotes ?? null;
    this.now = opts.now ?? Date.now;
    this.onConfigChange = opts.onConfigChange ?? null;
    this.clientOptions = opts.clientOptions ?? {};
    this.rateCapacity = opts.rateCapacity ?? 20;
    this.ratePerSecond = opts.ratePerSecond ?? 20;
    /** @type {Record<string, any>} */
    this.clients = {};
    /** @type {Record<string, {state:string, code:string, detail:string, label:string}>} */
    this.status = {};
    /** @type {Record<string, {received:number, forwarded:number, duplicates:number, rateLimited:number, gated:number, blank:number, last:number}>} */
    this.stats = {};
    /** @type {Record<string, Set<string>>} */
    this.seen = {};
    /** @type {Record<string, {tokens:number, last:number, dropped:number, warnedAt:number}>} */
    this.buckets = {};
    this.testSeq = 0;
    this.closed = false;
    for (const p of PLATFORMS) {
      this.stats[p] = { received: 0, forwarded: 0, duplicates: 0, rateLimited: 0, gated: 0, blank: 0, last: 0 };
      this.seen[p] = new Set();
      this.buckets[p] = { tokens: this.rateCapacity, last: this.now(), dropped: 0, warnedAt: 0 };
      this.status[p] = { state: 'idle', code: '', detail: '', label: '' };
      this.refreshStatus(p, false);
    }
  }

  get lang() {
    return this.config.lang;
  }

  /** Is the connector of that platform running (started and not stopped)? @param {string} name */
  isRunning(name) {
    return !!this.clients[name];
  }

  /** @param {string} name @param {boolean} [announce] */
  refreshStatus(name, announce = true) {
    if (this.clients[name]) return;
    const cfg = this.config.platforms[/** @type {'twitch'} */ (name)];
    this.setStatus(name, { state: cfg.enabled ? 'idle' : 'disabled', code: '', detail: '', label: cfg.channel }, announce);
  }

  /** @param {string} name @param {{state:string, code:string, detail:string, label:string}} s @param {boolean} [announce] */
  setStatus(name, s, announce = true) {
    const cur = this.status[name];
    if (cur && cur.state === s.state && cur.code === s.code && cur.detail === s.detail && cur.label === s.label) return;
    this.status[name] = s;
    if (announce) this.emit('status', { platform: name, ...s });
  }

  /** Status payload source for the Minecraft side. @param {string} name */
  statusOf(name) {
    return { platform: name, ...this.status[name] };
  }

  /** Snapshot for hello and for the dashboard. */
  snapshot() {
    /** @type {Record<string, any>} */
    const platforms = {};
    for (const p of PLATFORMS) {
      const cfg = /** @type {any} */ (this.config.platforms)[p];
      platforms[p] = { ...cfg, ...this.status[p], running: this.isRunning(p), stats: { ...this.stats[p] } };
    }
    return { platforms };
  }

  /** `pf` argument of protocol.encodeHello(). */
  helloPlatforms() {
    /** @type {Record<string, {state:string, enabled:boolean, channel:string}>} */
    const out = {};
    for (const p of PLATFORMS) {
      out[p] = { state: this.status[p].state, enabled: this.config.platforms[p].enabled, channel: this.config.platforms[p].channel };
    }
    return out;
  }

  // ------------------------------------------------------------------------------------------ lifecycle
  /**
   * Starts the given platforms (default: every enabled one).
   * @param {string[] | null} [names]
   * @returns {Promise<{started: string[], skipped: Array<{name: string, reason: string}>}>}
   */
  async start(names = null) {
    /** @type {string[]} */
    const started = [];
    /** @type {Array<{name:string, reason:string}>} */
    const skipped = [];
    const targets = (names && names.length ? names : [...PLATFORMS]).filter((n) => PLATFORMS.includes(n));
    await Promise.all(
      targets.map(async (name) => {
        const cfg = /** @type {any} */ (this.config.platforms)[name];
        if (!cfg.enabled) {
          if (names && names.length) skipped.push({ name, reason: 'disabled' });
          return;
        }
        if (this.clients[name]) {
          started.push(name);
          return;
        }
        const problem = channelProblem(name, cfg.channel);
        if (problem === 'empty' && !(name === 'kick' && cfg.chatroomId)) {
          this.setStatus(name, { state: 'error', code: 'bad_config', detail: 'no channel', label: '' });
          skipped.push({ name, reason: 'no_channel' });
          return;
        }
        if (problem === 'invalid') {
          this.setStatus(name, { state: 'error', code: 'bad_config', detail: 'invalid channel', label: cfg.channel });
          skipped.push({ name, reason: 'invalid' });
          return;
        }
        this.logger.info('hub', t(this.lang, 'pf.starting', name, cfg.channel || cfg.chatroomId));
        const options = { ...cfg, ...(this.clientOptions[name] ?? {}) };
        const client = await this.createClient(name, options, { logger: this.logger, emotes: name === 'twitch' ? this.emotes : undefined, now: this.now });
        if (this.closed || this.clients[name]) {
          client.stop?.();
          return;
        }
        this.clients[name] = client;
        client.on('status', (/** @type {any} */ s) => this.onClientStatus(name, client, s));
        client.on('message', (/** @type {any} */ m) => this.onClientMessage(name, client, m));
        started.push(name);
        await client.start();
      }),
    );
    return { started, skipped };
  }

  /** @param {string[] | null} [names] @returns {string[]} the platforms that were running */
  stop(names = null) {
    /** @type {string[]} */
    const stopped = [];
    const targets = (names && names.length ? names : [...PLATFORMS]).filter((n) => PLATFORMS.includes(n));
    for (const name of targets) {
      const client = this.clients[name];
      if (!client) continue;
      delete this.clients[name];
      try {
        client.stop();
      } catch (e) {
        this.logger.warn('hub', `stop ${name}: ${e instanceof Error ? e.message : e}`);
      }
      client.removeAllListeners();
      stopped.push(name);
      this.logger.info('hub', t(this.lang, 'pf.stopped', name));
      this.refreshStatus(name);
    }
    return stopped;
  }

  shutdown() {
    this.closed = true;
    this.stop(null);
    this.removeAllListeners();
  }

  /** @param {string} name @param {any} client @param {{state:string, code:string, detail:string, label:string}} s */
  onClientStatus(name, client, s) {
    if (this.clients[name] !== client) return;
    const cfg = /** @type {any} */ (this.config.platforms)[name];
    const next = { state: s.state, code: s.code ?? '', detail: s.detail ?? '', label: s.label || cfg.channel };
    this.setStatus(name, next);
    if (s.state === 'connected') this.logger.info('hub', t(this.lang, 'pf.connected', name, next.label));
    else if (s.state === 'error') this.logger.warn('hub', t(this.lang, 'pf.state', name, `${t(this.lang, 'code.' + (next.code || 'generic'))}${next.detail ? ` (${next.detail})` : ''}`));
  }

  // ------------------------------------------------------------------------------------------ configuration
  /**
   * Applies a partial configuration (dashboard / control channel) and reacts to the differences.
   * @param {any} patch
   * @returns {{config: import('./config.js').Config, restartRequired: boolean}}
   */
  applyConfigPatch(patch) {
    const old = this.config;
    const next = applyPatch(old, patch);
    this.config = next;
    const restartRequired =
      old.minecraft.port !== next.minecraft.port || old.minecraft.host !== next.minecraft.host ||
      old.web.port !== next.web.port || old.web.lan !== next.web.lan || old.web.token !== next.web.token;
    for (const name of PLATFORMS) {
      const o = /** @type {any} */ (old.platforms)[name];
      const n = /** @type {any} */ (next.platforms)[name];
      if (this.clients[name]) {
        if (!n.enabled) this.stop([name]);
        else if (o.channel !== n.channel || o.chatroomId !== n.chatroomId) {
          this.stop([name]);
          void this.start([name]);
        }
      } else this.refreshStatus(name);
    }
    try {
      this.onConfigChange?.(next);
    } catch (e) {
      this.logger.warn('hub', `config save: ${e instanceof Error ? e.message : e}`);
    }
    this.emit('config', next);
    return { config: next, restartRequired };
  }

  /** @param {string} name @param {Record<string, any>} patch */
  updatePlatform(name, patch) {
    return this.applyConfigPatch({ platforms: { [name]: patch } });
  }

  // ------------------------------------------------------------------------------------------ events
  /** @param {string} name */
  take(name) {
    const b = this.buckets[name];
    const now = this.now();
    b.tokens = Math.min(this.rateCapacity, b.tokens + ((now - b.last) / 1000) * this.ratePerSecond);
    b.last = now;
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return true;
    }
    b.dropped++;
    if (now - b.warnedAt > 10000) {
      this.logger.warn('hub', t(this.lang, 'pf.rate', name, b.dropped));
      b.warnedAt = now;
      b.dropped = 0;
    }
    return false;
  }

  /** @param {string} name @param {any} client @param {any} evt */
  onClientMessage(name, client, evt) {
    if (this.clients[name] !== client || !evt) return;
    const st = this.stats[name];
    const cfg = /** @type {any} */ (this.config.platforms)[name];
    st.received++;
    if ((evt.kind === 'gift' && !cfg.gifts) || (evt.kind === 'follow' && !cfg.follows)) {
      st.gated++;
      return;
    }
    const id = typeof evt.id === 'string' ? evt.id : '';
    if (id) {
      const seen = this.seen[name];
      if (seen.has(id)) {
        st.duplicates++;
        return;
      }
      seen.add(id);
      if (seen.size > DEDUPE_SIZE) seen.delete(/** @type {string} */ (seen.values().next().value));
    }
    if ((evt.kind ?? 'chat') === 'chat' && !this.take(name)) {
      st.rateLimited++;
      return;
    }
    this.deliver(name, evt, false);
  }

  /** @param {string} name @param {any} evt @param {boolean} isTest */
  deliver(name, evt, isTest) {
    const st = this.stats[name];
    const payload = encodeMessage({ ...evt, platform: name }, { maxChars: this.config.minecraft.maxChars });
    if (!payload) {
      st.blank++;
      return;
    }
    const w = JSON.parse(payload);
    const urls = evt.emoteUrls && typeof evt.emoteUrls === 'object' ? evt.emoteUrls : {};
    const emotes = (w.e ?? []).map((/** @type {[number, number]} */ r) => {
      const label = String(w.m).slice(r[0], r[1] + 1);
      return { start: r[0], end: r[1], name: label, url: typeof urls[label] === 'string' ? urls[label] : null };
    });
    const view = {
      id: w.i, platform: name, code: PLATFORM_CODE[/** @type {'twitch'} */ (name)], kind: w.k === 'g' ? 'gift' : w.k === 'f' ? 'follow' : 'chat',
      login: w.u, name: w.n, text: w.m, color: w.c ? '#' + w.c : '', roles: w.r ?? '', emotes, action: w.a === 1, count: w.x ?? 0,
      ts: w.t ?? this.now(), test: isTest,
    };
    st.forwarded++;
    st.last = this.now();
    this.emit('message', { payload, view, kind: w.k });
  }

  /** Injects a clearly labelled test message (dashboard button / `!tysc test`). @param {string} [text] */
  injectTest(text) {
    const platform = PLATFORMS.find((p) => this.config.platforms[p].enabled) ?? 'twitch';
    const fallback = this.lang === 'en' ? 'Hello from Take Your Stream Chat Bridge!' : 'Xin chào từ Take Your Stream Chat Bridge!';
    this.deliver(
      platform,
      { kind: 'chat', platform, id: `test-${++this.testSeq}`, login: 'tysc_test', name: 'TYSC Test', text: text || fallback, roles: {}, emotes: [], ts: this.now() },
      true,
    );
  }

  /**
   * Executes a control action coming from the add-on (scoreboard outbox) or from an in-game `!tysc` command.
   * @param {import('./protocol.js').parseControl extends (...a: any) => infer R ? NonNullable<R> : never} control
   * @returns {Promise<{ok: boolean, args: string[], resend?: boolean}>}
   */
  async applyControl(control) {
    const code = (/** @type {string} */ p) => PLATFORM_CODE[/** @type {'twitch'} */ (p)] ?? p;
    switch (control.a) {
      case 'hello':
        return { ok: true, args: ['hello'], resend: true };
      case 'start': {
        const r = await this.start(control.platforms ?? null);
        return r.started.length ? { ok: true, args: ['start', ...r.started.map(code)] } : { ok: false, args: ['start', r.skipped[0]?.reason ?? 'nothing'] };
      }
      case 'stop': {
        const stopped = this.stop(control.platforms ?? null);
        return { ok: true, args: ['stop', ...stopped.map(code)] };
      }
      case 'set': {
        if (!control.platform) return { ok: false, args: ['set'] };
        /** @type {Record<string, any>} */
        const patch = {};
        if (typeof control.enabled === 'boolean') patch.enabled = control.enabled;
        if (typeof control.channel === 'string') patch.channel = control.channel;
        if (typeof control.gifts === 'boolean') patch.gifts = control.gifts;
        if (typeof control.follows === 'boolean') patch.follows = control.follows;
        this.updatePlatform(control.platform, patch);
        return { ok: true, args: ['set', code(control.platform)] };
      }
      case 'test':
        this.injectTest(control.text);
        return { ok: true, args: ['test'] };
      default:
        return { ok: false, args: [String(control.a)] };
    }
  }
}
