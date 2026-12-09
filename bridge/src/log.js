// Small levelled logger with a ring buffer for the dashboard.
// Chat text is only ever logged at level "debug" (--verbose), as required by docs/ARCHITECTURE.md section 5.3.
import { EventEmitter } from 'node:events';

export const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };

/** Replaces control characters (terminal escape sequences!) so that user supplied text cannot garble the console. @param {unknown} s */
export function safeLine(s) {
  const str = String(s ?? '');
  let out = '';
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    out += c < 32 || (c >= 127 && c <= 159) || c === 0x2028 || c === 0x2029 ? ' ' : str[i];
  }
  return out;
}

export class Logger extends EventEmitter {
  /**
   * @param {{level?: keyof typeof LEVELS, ring?: number, sink?: ((line: string, entry: any) => void) | null, now?: () => number}} [opts]
   */
  constructor(opts = {}) {
    super();
    this.level = opts.level && opts.level in LEVELS ? opts.level : 'info';
    this.ringSize = opts.ring ?? 200;
    this.sink = opts.sink === undefined ? defaultSink : opts.sink;
    this.now = opts.now ?? Date.now;
    /** @type {Array<{t:number, level:string, scope:string, text:string}>} */
    this.ring = [];
  }

  /** @param {keyof typeof LEVELS} level */
  setLevel(level) {
    if (level in LEVELS) this.level = level;
  }

  /** @param {keyof typeof LEVELS} level */
  enabled(level) {
    return LEVELS[level] <= LEVELS[/** @type {keyof typeof LEVELS} */ (this.level)];
  }

  /** @param {keyof typeof LEVELS} level @param {string} scope @param {string} text */
  log(level, scope, text) {
    if (!this.enabled(level)) return;
    const entry = { t: this.now(), level, scope: safeLine(scope), text: safeLine(text).slice(0, 500) };
    this.ring.push(entry);
    if (this.ring.length > this.ringSize) this.ring.splice(0, this.ring.length - this.ringSize);
    if (this.sink) {
      try {
        this.sink(formatLine(entry), entry);
      } catch {
        /* a broken sink must never break the bridge */
      }
    }
    this.emit('log', entry);
  }

  /** @param {string} scope @param {string} text */
  error(scope, text) {
    this.log('error', scope, text);
  }
  /** @param {string} scope @param {string} text */
  warn(scope, text) {
    this.log('warn', scope, text);
  }
  /** @param {string} scope @param {string} text */
  info(scope, text) {
    this.log('info', scope, text);
  }
  /** @param {string} scope @param {string} text */
  debug(scope, text) {
    this.log('debug', scope, text);
  }

  entries() {
    return this.ring.slice();
  }
}

/** @param {{t:number, level:string, scope:string, text:string}} e */
export function formatLine(e) {
  const d = new Date(e.t);
  const p = (/** @type {number} */ n) => String(n).padStart(2, '0');
  const tag = e.level === 'error' ? 'ERROR' : e.level === 'warn' ? 'WARN ' : e.level === 'debug' ? 'DEBUG' : 'INFO ';
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${tag} [${e.scope}] ${e.text}`;
}

/** @param {string} line @param {{level:string}} entry */
function defaultSink(line, entry) {
  if (entry.level === 'error' || entry.level === 'warn') console.error(line);
  else console.log(line);
}
