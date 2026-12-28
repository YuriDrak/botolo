/**
 * One browser's socket, joined to one of its own at the gateway. The browser's connect frame says who it is with a token
 * that means nothing; the gateway's owner token goes in its place here. Everything after passes as it is, both ways:
 * frames, pings, closes. A side that can't keep up stops the other from being read, so the gateway sees the browser's
 * own slowness (it drops live pictures by it) and nothing piles up here.
 */
import { WebSocket, type RawData } from 'ws';

/** the gateway's limits: a message with pictures inline, and the connect frame */
export const FRAME_MAX = 64 * 1024 * 1024;
const FIRST_FRAME_MAX = 64 * 1024;
const HIGH = 1024 * 1024;
const LOW = 256 * 1024;
/** a side that hasn't caught up by then is gone (long: one big frame on a slow phone link takes minutes) */
const STALLED_MS = 10 * 60_000;
/** how long a closing side may take to say goodbye */
const CLOSE_MS = 2_000;

const sayable = (code: number): boolean => (code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code)) || (code >= 3000 && code <= 4999);

function shut(ws: WebSocket, code: number, reason = ''): void {
  if (ws.readyState === WebSocket.CLOSED) return;
  // not open yet: nobody to say anything to
  if (ws.readyState === WebSocket.CONNECTING) { ws.terminate(); return; }
  ws.resume();
  try { if (sayable(code)) ws.close(code, reason); else ws.close(); } catch { ws.terminate(); }
  setTimeout(() => ws.terminate(), CLOSE_MS).unref();
}

/** The browser's first frame with the owner's token in it, or null when it is no connect frame. */
export function withToken(data: RawData, isBinary: boolean, token: string): string | null {
  const raw = data as Buffer;
  if (isBinary || raw.length > FIRST_FRAME_MAX) return null;
  try {
    const f = JSON.parse(raw.toString('utf8')) as { type?: unknown } | null;
    if (!f || typeof f !== 'object' || Array.isArray(f) || f.type !== 'connect') return null;
    return JSON.stringify({ ...f, token });
  } catch { return null; }
}

/** `used`: the browser sent something. The answer ends both sides (a session that is over). */
export function relay(browser: WebSocket, o: { port: number; token: string; used(): void; warn(why: string): void }): (code: number, reason: string) => void {
  const gateway = new WebSocket(`ws://127.0.0.1:${o.port}/ws`, { autoPong: false, perMessageDeflate: false, maxPayload: FRAME_MAX, handshakeTimeout: 10_000 });
  let over = false;
  let first = true;
  /** what the browser sent before the gateway's side opened (it is paused, but what had already arrived still comes) */
  let early: (() => void)[] | null = [];
  const stalls = new Map<WebSocket, NodeJS.Timeout>();

  const end = (browserCode: number, browserReason: string, gatewayCode = 1000, gatewayReason = ''): void => {
    if (over) return;
    over = true;
    for (const t of stalls.values()) clearTimeout(t);
    shut(browser, browserCode, browserReason);
    shut(gateway, gatewayCode, gatewayReason);
  };

  const pass = (from: WebSocket, to: WebSocket, data: RawData | string, isBinary: boolean): void => {
    if (over || to.readyState !== WebSocket.OPEN) return;
    to.send(data, { binary: isBinary }, () => {
      if (!from.isPaused || to.bufferedAmount > LOW || !stalls.has(from)) return;
      clearTimeout(stalls.get(from));
      stalls.delete(from);
      from.resume();
    });
    if (to.bufferedAmount <= HIGH || stalls.has(from)) return;
    from.pause();
    stalls.set(from, setTimeout(() => { o.warn('a socket never caught up'); browser.terminate(); gateway.terminate(); }, STALLED_MS));
  };

  browser.pause();
  gateway.on('open', () => {
    const waiting = early ?? [];
    early = null;
    for (const send of waiting) send();
    if (!over && !stalls.has(browser)) browser.resume();
  });
  browser.on('message', (data, isBinary) => {
    if (over) return;
    o.used();
    let out: RawData | string = data;
    if (first) {
      const f = withToken(data, isBinary, o.token);
      if (f === null) { end(1008, 'bad_connect'); return; }
      first = false;
      out = f;
    }
    const send = (): void => pass(browser, gateway, out, isBinary);
    if (early) early.push(send); else send();
  });
  gateway.on('message', (data, isBinary) => pass(gateway, browser, data, isBinary));

  for (const [from, to] of [[browser, gateway], [gateway, browser]] as const) {
    from.on('ping', (d) => { if (to.readyState === WebSocket.OPEN) to.ping(d); });
    from.on('pong', (d) => { if (to.readyState === WebSocket.OPEN) to.pong(d); });
  }
  browser.on('close', (code, reason) => end(1000, '', code, reason.toString()));
  // the gateway going without a word (it is restarting): the browser is told to try again
  gateway.on('close', (code, reason) => (sayable(code) || code === 1005 ? end(code, reason.toString()) : end(1012, 'restarting')));
  browser.on('error', (e) => o.warn(e.message));
  gateway.on('error', (e) => o.warn(e.message));
  return (code, reason) => end(code, reason);
}
