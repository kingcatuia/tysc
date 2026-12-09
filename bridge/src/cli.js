// Command line parsing (kept separate from index.js so that it can be unit-tested).

/**
 * @typedef {{port?: number, webPort?: number, lan: boolean, token?: string, config?: string, lang?: 'vi'|'en',
 *            autostart?: false, open?: true, demo: boolean, verbose: boolean, version: boolean, help: boolean}} CliOptions
 */

/**
 * @param {string[]} argv arguments after the script name
 * @returns {{ok: true, opts: CliOptions} | {ok: false, key: string, args: string[]}} key = i18n key of the error
 */
export function parseCliArgs(argv) {
  /** @type {CliOptions} */
  const opts = { lan: false, demo: false, verbose: false, version: false, help: false };
  const list = [...argv];
  while (list.length) {
    let arg = /** @type {string} */ (list.shift());
    /** @type {string | undefined} */
    let inline;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq > 2) {
      inline = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    /** @type {(name: string) => string | null} */
    const value = (name) => {
      const v = inline !== undefined ? inline : list.shift();
      return v === undefined || (inline === undefined && v.startsWith('--')) ? null : v;
    };
    /** @param {string} name @param {string} v */
    const port = (name, v) => {
      const n = Number(v);
      return /^\d{1,5}$/.test(v) && n >= 0 && n <= 65535 ? n : null;
    };
    switch (arg) {
      case '--help':
      case '-h':
        opts.help = true;
        break;
      case '--version':
      case '-v':
        opts.version = true;
        break;
      case '--lan':
        opts.lan = true;
        break;
      case '--verbose':
        opts.verbose = true;
        break;
      case '--demo':
        opts.demo = true;
        break;
      case '--no-autostart':
        opts.autostart = false;
        break;
      case '--open':
        opts.open = true;
        break;
      case '--port':
      case '--web-port': {
        const v = value(arg);
        if (v === null) return { ok: false, key: 'cli.missing', args: [arg] };
        const n = port(arg, v);
        if (n === null) return { ok: false, key: 'cli.bad_value', args: [arg, v] };
        if (arg === '--port') opts.port = n;
        else opts.webPort = n;
        break;
      }
      case '--token':
      case '--config': {
        const v = value(arg);
        if (v === null || v === '') return { ok: false, key: 'cli.missing', args: [arg] };
        if (arg === '--token') {
          if (!/^[A-Za-z0-9._~-]{4,64}$/.test(v)) return { ok: false, key: 'cli.bad_value', args: [arg, '(4-64 chars: A-Z a-z 0-9 . _ ~ -)'] };
          opts.token = v;
        } else opts.config = v;
        break;
      }
      case '--lang': {
        const v = value(arg);
        if (v === null) return { ok: false, key: 'cli.missing', args: [arg] };
        if (v !== 'vi' && v !== 'en') return { ok: false, key: 'cli.bad_value', args: [arg, v] };
        opts.lang = v;
        break;
      }
      default:
        return { ok: false, key: 'cli.unknown', args: [arg] };
    }
  }
  return { ok: true, opts };
}
