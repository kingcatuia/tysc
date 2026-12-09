// --demo: sends clearly labelled DEMO messages so that the whole chain (Bridge -> /connect -> add-on) can be checked without a stream.
// These are never presented as real viewers: every name starts with "Demo" and the dashboard marks them as test messages.
import { PLATFORMS } from './protocol.js';

const LINES = [
  ['Xin chào mọi người!', 'vi'],
  ['Hello from the demo generator', 'en'],
  ['Tin nhắn thử nghiệm số %n', 'vi'],
  ['This bubble should float near you (%n)', 'en'],
  ['Chat đang hiện trong Minecraft rồi nè', 'vi'],
  ['/me waves at the camera', 'en'],
];

/**
 * @param {import('./hub.js').Hub} hub
 * @param {{intervalMs?: number}} [opts]
 * @returns {() => void} stop function
 */
export function startDemo(hub, opts = {}) {
  let n = 0;
  const timer = setInterval(() => {
    n++;
    const platform = PLATFORMS[n % PLATFORMS.length];
    const [text] = LINES[n % LINES.length];
    const action = text.startsWith('/me ');
    hub.deliver(
      platform,
      {
        kind: 'chat', platform, id: `demo-${n}`, login: `demo_viewer${(n % 4) + 1}`, name: `Demo Viewer ${(n % 4) + 1}`,
        text: (action ? text.slice(4) : text).replace('%n', String(n)), roles: n % 5 === 0 ? { moderator: true } : n % 3 === 0 ? { subscriber: true } : {},
        emotes: [], action, ts: Date.now(),
      },
      true,
    );
  }, opts.intervalMs ?? 4000);
  return () => clearInterval(timer);
}
