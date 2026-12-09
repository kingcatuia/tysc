// Shared helpers for the offline tests.
import net from 'node:net';
import http from 'node:http';
import { once } from 'node:events';

/** Polls a condition. @param {() => any} cond @param {number} [ms] @param {string} [what] */
export async function waitFor(cond, ms = 3000, what = 'condition') {
  const end = Date.now() + ms;
  for (;;) {
    const v = await cond();
    if (v) return v;
    if (Date.now() > end) throw new Error('timeout waiting for ' + what);
    await new Promise((r) => setTimeout(r, 8));
  }
}

export const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** Counts the event-loop resources that would keep the process alive. */
export function handles() {
  const info = process.getActiveResourcesInfo();
  const count = (/** @type {string} */ n) => info.filter((x) => x === n).length;
  return { timers: count('Timeout'), sockets: count('TCPSocketWrap') + count('TLSWrap'), servers: count('TCPServerWrap') };
}

/** Asserts that nothing was leaked compared to a snapshot taken before the test. @param {ReturnType<typeof handles>} before */
export async function expectNoLeaks(before, assert) {
  await waitFor(() => {
    const now = handles();
    return now.timers <= before.timers && now.sockets <= before.sockets && now.servers <= before.servers;
  }, 2000, 'no leaked handles').catch(() => {
    assert.fail('leaked handles: before ' + JSON.stringify(before) + ' after ' + JSON.stringify(handles()));
  });
}

/**
 * Fake line based TCP server (IRC). Records received lines per connection.
 * @param {(conn: {socket: net.Socket, lines: string[], send: (l: string) => void}, server: any) => void} onConn
 */
export async function fakeTcpServer(onConn) {
  /** @type {Set<net.Socket>} */
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    /** @type {string[]} */
    const lines = [];
    let buf = '';
    const conn = { socket, lines, send: (/** @type {string} */ l) => socket.write(l + '\r\n') };
    socket.setEncoding('utf8');
    socket.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        lines.push(buf.slice(0, i).replace(/\r$/, ''));
        buf = buf.slice(i + 1);
      }
    });
    onConn(conn, api);
  });
  const api = {
    server,
    port: 0,
    sockets,
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise((r) => server.close(() => r(undefined)));
    },
  };
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  api.port = /** @type {net.AddressInfo} */ (server.address()).port;
  return api;
}

/**
 * Fake HTTP server. handler(req, res, body) may be async.
 * @param {(req: http.IncomingMessage, res: http.ServerResponse, body: string) => void | Promise<void>} handler
 */
export async function fakeHttpServer(handler) {
  /** @type {Set<import('node:net').Socket>} */
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      Promise.resolve(handler(req, res, body)).catch((e) => {
        res.statusCode = 500;
        res.end(String(e));
      });
    });
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = /** @type {net.AddressInfo} */ (server.address()).port;
  return {
    server,
    port,
    url: `http://127.0.0.1:${port}`,
    async close() {
      for (const s of sockets) s.destroy();
      await new Promise((r) => server.close(() => r(undefined)));
    },
  };
}

/** Collects events of an emitter. @param {import('node:events').EventEmitter} em @param {string} name */
export function collect(em, name) {
  /** @type {any[]} */
  const items = [];
  em.on(name, (x) => items.push(x));
  return items;
}
