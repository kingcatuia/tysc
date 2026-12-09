// Local network helpers (for the "/connect ws://<ip>:<port>" hint).
import { readFileSync } from 'node:fs';
import os from 'node:os';

const IPV4 = /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

/**
 * Android app: os.networkInterfaces() is refused on Android 11+, so the Java side writes the real addresses into a file
 * (TYSC_LAN_IPS_FILE, re-read on every call because Wi-Fi can change while the Bridge runs) or, for a fixed list, TYSC_LAN_IPS.
 * Returns null when neither is set (PC and Termux keep using the operating system).
 * @param {Record<string, string | undefined>} env
 * @returns {string[] | null}
 */
function forcedAddresses(env) {
  /** @type {string | undefined} */
  let text;
  if (env.TYSC_LAN_IPS_FILE) {
    try {
      text = readFileSync(env.TYSC_LAN_IPS_FILE, 'utf8');
    } catch {
      text = undefined; // not written yet: fall back to the operating system
    }
  }
  if (text === undefined && env.TYSC_LAN_IPS !== undefined) text = env.TYSC_LAN_IPS;
  if (text === undefined) return null;
  return text.split(/[\s,;]+/).filter((a) => IPV4.test(a) && !a.startsWith('127.') && !a.startsWith('169.254.') && a !== '0.0.0.0');
}

/**
 * IPv4 addresses of this device that another device on the same network could use, private ranges first.
 * @param {() => Record<string, os.NetworkInterfaceInfo[] | undefined>} [source]
 * @param {Record<string, string | undefined>} [env]
 * @returns {string[]}
 */
export function lanAddresses(source = os.networkInterfaces, env = process.env) {
  /** @type {string[]} */
  const out = [];
  const forced = forcedAddresses(env);
  if (forced) out.push(...forced);
  else {
    let ifaces = {};
    try {
      ifaces = source();
    } catch {
      return out; // some Android / Termux setups refuse to list interfaces
    }
    for (const list of Object.values(ifaces)) {
      for (const i of list ?? []) {
        if ((i.family === 'IPv4' || /** @type {any} */ (i.family) === 4) && !i.internal && !i.address.startsWith('169.254.')) out.push(i.address);
      }
    }
  }
  const rank = (/** @type {string} */ a) => (/^192\.168\./.test(a) ? 0 : /^10\./.test(a) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a) ? 2 : 3);
  return [...new Set(out)].sort((a, b) => rank(a) - rank(b));
}
