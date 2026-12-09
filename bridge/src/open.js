// --open: opens the dashboard in the default browser of the device that runs the Bridge. Best effort: a failure is never fatal,
// the address is always printed in the console as well.
import { spawn } from 'node:child_process';

/**
 * @param {string} url
 * @param {string} [platform] process.platform
 * @param {Record<string, string | undefined>} [env]
 * @returns {{cmd: string, args: string[]}}
 */
export function openCommand(url, platform = process.platform, env = process.env) {
  if (env.TERMUX_VERSION || (env.PREFIX ?? '').includes('com.termux')) return { cmd: 'termux-open-url', args: [url] };
  if (platform === 'win32') return { cmd: 'cmd', args: ['/c', 'start', '', url] };
  if (platform === 'darwin') return { cmd: 'open', args: [url] };
  return { cmd: 'xdg-open', args: [url] };
}

/**
 * @param {string} url
 * @param {{spawnFn?: typeof spawn, platform?: string, env?: Record<string, string | undefined>}} [o]
 * @returns {boolean} false when the opener could not even be started
 */
export function openBrowser(url, o = {}) {
  if (!/^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}\/(?:\?token=[A-Za-z0-9._~-]{4,64})?$/.test(url)) return false;
  const { cmd, args } = openCommand(url, o.platform, o.env);
  try {
    const child = (o.spawnFn ?? spawn)(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}
