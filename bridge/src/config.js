// Configuration file (default ./tysc-bridge.config.json): defaults, validation, atomic save.
// The Bridge never auto-joins somebody else's channel: every channel defaults to empty (docs/ARCHITECTURE.md section 5.2).
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { PLATFORMS, sanitiseText } from './protocol.js';

export const CONFIG_VERSION = 1;
export const DEFAULT_CONFIG_FILE = 'tysc-bridge.config.json';

export function defaultConfig() {
  return {
    version: CONFIG_VERSION,
    lang: 'vi',
    minecraft: { port: 19131, host: '0.0.0.0', maxChars: 200, maxPerSecond: 6, controlPoll: true },
    web: { port: 8787, lan: false, token: '' },
    autostart: false,
    platforms: {
      twitch: { enabled: true, channel: '' },
      youtube: { enabled: false, channel: '' },
      kick: { enabled: false, channel: '', chatroomId: '' },
      tiktok: { enabled: false, channel: '', gifts: false, follows: false },
    },
  };
}

/** @typedef {ReturnType<typeof defaultConfig>} Config */

/** @param {unknown} v @param {number} lo @param {number} hi @param {number} dflt */
function int(v, lo, hi, dflt) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, Math.floor(n)));
}

/** @param {unknown} v @param {boolean} dflt */
function bool(v, dflt) {
  return typeof v === 'boolean' ? v : dflt;
}

/** @param {unknown} v @param {number} max */
function str(v, max) {
  return typeof v === 'string' ? sanitiseText(v, max, [], false).text : '';
}

/**
 * Extracts the plain channel name from what a user may paste (URL, "@name", "#name").
 * @param {string} platform
 * @param {unknown} input
 * @returns {string}
 */
export function normaliseChannel(platform, input) {
  let s = str(input, 200);
  if (!s) return '';
  const stripUrl = (/** @type {RegExp} */ re) => {
    const m = re.exec(s);
    if (m) s = m[1];
  };
  if (platform === 'twitch') {
    stripUrl(/^(?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\/([^/?#\s]+)/i);
    s = s.replace(/^[#@]+/, '').toLowerCase();
  } else if (platform === 'kick') {
    stripUrl(/^(?:https?:\/\/)?(?:www\.)?kick\.com\/([^/?#\s]+)/i);
    s = s.replace(/^@+/, '').toLowerCase().replace(/_/g, '-');
  } else if (platform === 'tiktok') {
    stripUrl(/^(?:https?:\/\/)?(?:www\.|m\.)?tiktok\.com\/@([^/?#\s]+)/i);
    s = s.replace(/^@+/, '');
  }
  // youtube: handle, channel id, video id or URL are all accepted as typed; the connector interprets them
  return s.trim();
}

/** Whether a normalised channel can be used. @param {string} platform @param {string} channel */
export function channelProblem(platform, channel) {
  if (!channel) return 'empty';
  if (platform === 'twitch' && !/^[a-z0-9_]{1,25}$/.test(channel)) return 'invalid';
  if (platform === 'kick' && !/^[a-z0-9_-]{1,50}$/.test(channel)) return 'invalid';
  if (platform === 'tiktok' && !/^[A-Za-z0-9_.]{1,40}$/.test(channel)) return 'invalid';
  return null;
}

/**
 * Validates arbitrary data into a complete config. Never throws; unknown keys are dropped.
 * @param {any} raw
 * @returns {Config}
 */
export function validateConfig(raw) {
  const d = defaultConfig();
  const r = raw && typeof raw === 'object' ? raw : {};
  const mc = r.minecraft && typeof r.minecraft === 'object' ? r.minecraft : {};
  const web = r.web && typeof r.web === 'object' ? r.web : {};
  const pf = r.platforms && typeof r.platforms === 'object' ? r.platforms : {};
  const host = typeof mc.host === 'string' && /^[A-Za-z0-9._:-]{1,100}$/.test(mc.host.trim()) ? mc.host.trim() : d.minecraft.host;
  const out = {
    version: CONFIG_VERSION,
    lang: r.lang === 'en' ? 'en' : 'vi',
    minecraft: {
      port: int(mc.port, 1, 65535, d.minecraft.port),
      host,
      maxChars: int(mc.maxChars, 20, 300, d.minecraft.maxChars),
      maxPerSecond: int(mc.maxPerSecond, 1, 20, d.minecraft.maxPerSecond),
      controlPoll: bool(mc.controlPoll, d.minecraft.controlPoll),
    },
    web: {
      port: int(web.port, 1, 65535, d.web.port),
      lan: bool(web.lan, d.web.lan),
      token: str(web.token, 64).replace(/[^A-Za-z0-9._~-]/g, ''),
    },
    autostart: bool(r.autostart, d.autostart),
    platforms: {
      twitch: { enabled: bool(pf.twitch?.enabled, d.platforms.twitch.enabled), channel: normaliseChannel('twitch', pf.twitch?.channel) },
      youtube: { enabled: bool(pf.youtube?.enabled, d.platforms.youtube.enabled), channel: normaliseChannel('youtube', pf.youtube?.channel) },
      kick: {
        enabled: bool(pf.kick?.enabled, d.platforms.kick.enabled),
        channel: normaliseChannel('kick', pf.kick?.channel),
        chatroomId: str(pf.kick?.chatroomId, 20).replace(/[^0-9]/g, ''),
      },
      tiktok: {
        enabled: bool(pf.tiktok?.enabled, d.platforms.tiktok.enabled),
        channel: normaliseChannel('tiktok', pf.tiktok?.channel),
        gifts: bool(pf.tiktok?.gifts, d.platforms.tiktok.gifts),
        follows: bool(pf.tiktok?.follows, d.platforms.tiktok.follows),
      },
    },
  };
  return out;
}

/**
 * Applies a partial change (dashboard / control channel) and validates the result.
 * @param {Config} config
 * @param {any} patch
 * @returns {Config}
 */
export function applyPatch(config, patch) {
  const base = JSON.parse(JSON.stringify(config));
  const p = patch && typeof patch === 'object' ? patch : {};
  if (p.lang === 'vi' || p.lang === 'en') base.lang = p.lang;
  if (typeof p.autostart === 'boolean') base.autostart = p.autostart;
  for (const section of ['minecraft', 'web']) {
    if (p[section] && typeof p[section] === 'object') Object.assign(base[section], p[section]);
  }
  if (p.platforms && typeof p.platforms === 'object') {
    for (const name of PLATFORMS) {
      if (p.platforms[name] && typeof p.platforms[name] === 'object') Object.assign(base.platforms[name], p.platforms[name]);
    }
  }
  return validateConfig(base);
}

/**
 * Reads the config file. A missing file gives the defaults; a broken file is copied to "<file>.bad" first.
 * @param {string} file
 * @returns {{config: Config, exists: boolean, error?: string, backup?: string}}
 */
export function loadConfig(file) {
  if (!existsSync(file)) return { config: defaultConfig(), exists: false };
  try {
    const raw = readFileSync(file, 'utf8');
    const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw; // tolerate a BOM (Windows Notepad)
    return { config: validateConfig(JSON.parse(text)), exists: true };
  } catch (e) {
    const backup = file + '.bad';
    try {
      copyFileSync(file, backup);
    } catch {
      /* ignore */
    }
    return { config: defaultConfig(), exists: true, error: e instanceof Error ? e.message : String(e), backup };
  }
}

/**
 * Atomic save (temp file + rename), owner-only permissions because the file may hold an access token.
 * @param {string} file
 * @param {Config} config
 * @returns {{ok: true} | {ok: false, error: string}}
 */
export function saveConfig(file, config) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    writeFileSync(tmp, JSON.stringify(config, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, file);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
