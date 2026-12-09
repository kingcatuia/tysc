// Base class of every platform connector.
//
// Events:  'status'  {state, code, detail, label}      state in idle|connecting|connected|offline|error ; code = protocol error code
//          'message' {kind:'chat'|'gift'|'follow', platform, id, login, name, text, color, roles, emotes:[{start,end}],
//                     emoteUrls:{name:url}, action, count, ts}
// Contract: start() never rejects, stop() is synchronous and clears every timer / socket / request (tests assert no leaks).
import { EventEmitter } from 'node:events';
import { HttpError } from '../http.js';
import { ERROR_CODES } from '../protocol.js';

export const DEFAULT_BACKOFF = [3000, 5000, 10000, 20000, 30000];

/** Error carrying a protocol error code (see ERROR_CODES) and the status state to show (offline = the stream is simply not running). */
export class ChatError extends Error {
  /** @param {string} code @param {'offline'|'error'} state @param {string} detail */
  constructor(code, state, detail) {
    super(detail);
    this.code = code;
    this.state = state;
  }
}

/** Maps anything thrown by a connector to a status. @param {unknown} e @returns {{state: 'offline'|'error', code: string, detail: string}} */
export function classifyError(e) {
  if (e instanceof ChatError) return { state: e.state, code: e.code, detail: e.message };
  if (e instanceof HttpError) return { state: 'error', code: 'network', detail: e.message };
  return { state: 'error', code: 'generic', detail: e instanceof Error ? e.message : String(e) };
}

export class PlatformClient extends EventEmitter {
  /**
   * @param {string} name twitch | youtube | kick | tiktok
   * @param {Record<string, any>} options connector options (channel, base URLs for tests, ...)
   * @param {{logger?: any, http?: any, emotes?: any, now?: () => number}} [deps]
   */
  constructor(name, options = {}, deps = {}) {
    super();
    this.name = name;
    this.options = options;
    this.deps = deps;
    this.logger = deps.logger ?? { error() {}, warn() {}, info() {}, debug() {} };
    this.now = deps.now ?? Date.now;
    this.state = 'idle';
    this.code = '';
    this.detail = '';
    this.label = '';
    this.stopped = true;
    this.generation = 0;
    /** @type {Set<ReturnType<typeof setTimeout>>} */
    this.timers = new Set();
    /** @type {Set<{destroy?: () => void, terminate?: () => void, close?: () => void}>} */
    this.sockets = new Set();
    /** @type {Set<AbortController>} */
    this.aborters = new Set();
    this.attempt = 0;
    /** @type {null | (() => void)} */
    this.pauseResolve = null;
  }

  get running() {
    return !this.stopped;
  }

  /** Subclasses implement the connection. Called once by start(). @returns {Promise<void>} */
  async run() {}

  async start() {
    if (!this.stopped) return;
    this.stopped = false;
    this.generation++;
    this.attempt = 0;
    try {
      await this.run();
    } catch (e) {
      this.fail('generic', e);
    }
  }

  stop() {
    const was = !this.stopped;
    this.stopped = true;
    this.generation++;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    for (const a of this.aborters) a.abort();
    this.aborters.clear();
    for (const s of [...this.sockets]) this.closeSocket(s);
    this.sockets.clear();
    this.onStop();
    const wake = this.pauseResolve;
    this.pauseResolve = null;
    wake?.();
    if (was || this.state !== 'idle') this.setStatus('idle', { label: this.label });
  }

  /** True while the run that started with generation `gen` is still the current one. @param {number} gen */
  alive(gen) {
    return !this.stopped && this.generation === gen;
  }

  /** Sleeps for `ms`; stop() wakes it up at once (callers check alive() afterwards). @param {number} ms @returns {Promise<void>} */
  pause(ms) {
    return new Promise((resolve) => {
      this.pauseResolve = resolve;
      this.later(() => {
        this.pauseResolve = null;
        resolve();
      }, ms);
    });
  }

  /** Hook for subclasses to reset their own fields. */
  onStop() {}

  /**
   * @param {'idle'|'connecting'|'connected'|'offline'|'error'} state
   * @param {{code?: string, detail?: string, label?: string}} [info]
   */
  setStatus(state, info = {}) {
    const code = info.code && ERROR_CODES.includes(info.code) ? info.code : info.code ? 'generic' : '';
    const detail = String(info.detail ?? '').slice(0, 80);
    const label = info.label ?? this.label;
    if (state === this.state && code === this.code && detail === this.detail && label === this.label) return;
    this.state = state;
    this.code = code;
    this.detail = detail;
    this.label = label;
    this.emit('status', { state, code, detail, label });
  }

  /** @param {string} code @param {unknown} err */
  fail(code, err) {
    const detail = err instanceof Error ? err.message : String(err ?? '');
    this.logger.debug(this.name, `${code}: ${detail}`);
    this.setStatus('error', { code, detail });
  }

  /** @param {Record<string, any>} evt */
  emitMessage(evt) {
    if (this.stopped) return;
    this.emit('message', { platform: this.name, kind: 'chat', roles: {}, emotes: [], ts: this.now(), ...evt });
  }

  /** Tracked timer: cleared by stop(). @param {() => void} fn @param {number} ms */
  later(fn, ms) {
    const gen = this.generation;
    const t = setTimeout(() => {
      this.timers.delete(t);
      if (this.generation !== gen || this.stopped) return;
      try {
        fn();
      } catch (e) {
        this.logger.warn(this.name, `timer: ${e instanceof Error ? e.message : e}`);
      }
    }, ms);
    this.timers.add(t);
    return t;
  }

  /** @param {ReturnType<typeof setTimeout>} t */
  cancel(t) {
    clearTimeout(t);
    this.timers.delete(t);
  }

  /** Controller aborted by stop(). */
  newAbort() {
    const ac = new AbortController();
    this.aborters.add(ac);
    return ac;
  }

  /** @param {AbortController} ac */
  doneAbort(ac) {
    this.aborters.delete(ac);
  }

  /** @param {any} s socket-like */
  track(s) {
    this.sockets.add(s);
    return s;
  }

  /** @param {any} s */
  closeSocket(s) {
    this.sockets.delete(s);
    try {
      if (typeof s.removeAllListeners === 'function') {
        s.removeAllListeners('message');
        s.removeAllListeners('data');
      }
      if (typeof s.terminate === 'function') s.terminate();
      else if (typeof s.destroy === 'function') s.destroy();
      else if (typeof s.close === 'function') s.close();
    } catch {
      /* ignore */
    }
  }

  /** Delay before the next reconnect attempt. @param {number[]} [steps] */
  nextDelay(steps = this.options.backoff ?? DEFAULT_BACKOFF) {
    const d = steps[Math.min(this.attempt, steps.length - 1)];
    this.attempt++;
    return d;
  }
}
