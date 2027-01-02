/**
 * The web door: the only part of a self-hosted AppuBot a browser on the internet reaches (behind a proxy that ends
 * HTTPS). The gateway trusts whoever is on loopback with the owner's token, so it is never exposed itself: the door
 * asks for a password and an authenticator code, then passes on a short list of paths, adding the token on its side.
 * Whoever gets through can run commands on this computer, so everything here says no unless it has a reason not to.
 *
 *  - Host must be `publicUrl`'s, on every request and upgrade; Origin too, on every POST and on /ws.
 *  - The session is a `__Host-` cookie (HttpOnly, Secure, SameSite=Strict), kept as a hash (`loginStore.ts`). When it
 *    ends, by whatever hand, its sockets and transfers end within a second.
 *  - The first setup needs the one-time token from the terminal, so nobody can claim a new server first.
 *  - Bots' pages and files are on this origin but can't act as the app (`policy.ts`).
 *
 * An app's sign-in comes back from another site, without a SameSite=Strict cookie. Those paths alone then get a page
 * with nothing in it that opens the same address again (`returnPage`): from there it is this site's own visit, cookie
 * and all, and only then does anything reach the gateway, which ties it to the sign-in it began by its `state` (PKCE).
 */
import { createReadStream } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isIP } from 'node:net';
import type { Duplex } from 'node:stream';
import type { DirectoryFetch } from '@appubot/chat-core';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
import { IMESSAGE_SIGNED_IN_PATH, UPLOAD_MAX, isLoopbackAddress, plainIp } from '@appubot/protocol';
import { errMsg, sha256, type Logger } from '../../main/core/util';
import { TryLimits } from './limits';
import { KNOWN_MAX_MS, LoginStore, SESSION_MAX_MS, type SignedIn, type StoredSession, type Visitor } from './loginStore';
import { marketplaceFile } from './marketplace';
import { DOOR_ASSETS, loginPage, returnPage, setupPage } from './pages';
import { checkPassword, hashPassword, passwordProblem } from './password';
import { doorPeers, isWildcard, type Peers } from './peers';
import { DOOR_CSP, RETURN_CSP, RUNNING_DESTS, baseHeaders, fileHeaders, pageHeaders, type Headers } from './policy';
import { pass } from './proxy';
import { FRAME_MAX, relay } from './relay';
import { newTotpSecret, otpauthUrl, totpStep } from './totp';
import { Ui } from './ui';
import { WebPushStore, parseSubscription } from './webPush';

export { createSetupToken, isSetUp, resetLogin, type SetupToken } from './loginStore';

const SW_JS = `'use strict';
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener('push', (e) => {
  let d = { title: 'Botolo', body: '', url: '/', tag: undefined };
  try { if (e.data) d = { ...d, ...e.data.json() }; } catch { d.body = e.data ? e.data.text() : ''; }
  e.waitUntil(self.registration.showNotification(d.title || 'Botolo', {
    body: d.body || '',
    tag: d.tag || undefined,
    data: { url: typeof d.url === 'string' && d.url.startsWith('/') ? d.url : '/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow(target);
  }));
});
`;

export interface DoorOptions {
  port: number;
  /** for a reverse proxy that isn't on this computer's loopback (`peers.ts`); absent: loopback alone */
  peers?: Peers;
  /** where browsers find it: `https://bot.example.com`, or `http://localhost:PORT` on this computer or through an SSH tunnel */
  publicUrl: string;
  /** the built app */
  webDir: string;
  configDir: string;
  gateway: { port(): number; ownerToken: string };
  log: Logger;
  name?: string;
  /** the tests' stand-in for appu.bot */
  directoryFetch?: DirectoryFetch;
}

/** a socket closed with this: signed out, there is no point in trying again without signing in */
export const SIGNED_OUT_CODE = 4401;

const BODY_MAX = 8 * 1024;
const BODY_MS = 10_000;
/** room for the form around the file */
const UPLOAD_ROOM = 64 * 1024;
const SWEEP_MS = 1_000;
/** the second address may not be there yet (Docker's, at boot): asked for again this often */
const LISTEN_AGAIN_MS = 5_000;
/** a gateway id as it may stand in a path */
const ID = /^(?!\.{1,2}$)[\w.~-]{1,200}$/;
const RETURNS = new Set(['/apps/signed-in', '/connectors/signed-in', IMESSAGE_SIGNED_IN_PATH]);
const WRONG = 'That password or code isn’t right.';
const BAD_TOKEN = 'That setup token isn’t valid any more. Make a new one in the terminal.';

/** An answer other than the good one. */
class Refusal extends Error {
  constructor(readonly status: number, message: string, readonly headers: Headers = {}) { super(message); }
}

/** `publicUrl` as an origin; anything that would send the login in the clear, or isn't only an origin, throws. */
export function publicOrigin(raw: string): { origin: string; host: string; https: boolean } {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error(`The public address isn't a URL: ${raw}`); }
  const https = u.protocol === 'https:';
  if (!https && !(u.protocol === 'http:' && isLoopbackAddress(u.hostname))) throw new Error('The public address must start with https:// (http:// only for localhost)');
  if (u.pathname !== '/' || u.search || u.hash || u.username || u.password) throw new Error('The public address must be only a name, like https://bot.example.com');
  return { origin: u.origin, host: u.host, https };
}

function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

/** The browser's address: the last one the proxy wrote down (earlier ones are the client's own word). */
function addressOf(req: IncomingMessage, peers: Peers): string {
  const peer = plainIp(req.socket.remoteAddress);
  if (!peers.known(peer)) return peer;
  const raw = req.headers['x-forwarded-for'];
  const last = plainIp((Array.isArray(raw) ? raw.join(',') : raw ?? '').split(',').at(-1));
  return isIP(last) ? last : peer;
}

const visitor = (req: IncomingMessage, peers: Peers): Visitor => ({ address: addressOf(req, peers), device: (req.headers['user-agent'] ?? '').replace(/[^\x20-\x7e]/g, '').slice(0, 200) });

/** A small JSON body, read within `BODY_MS`. */
function jsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) throw new Refusal(415, 'Expected JSON');
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => done(new Refusal(408, 'Too slow')), BODY_MS);
    const done = (e?: Error): void => {
      clearTimeout(timer);
      req.off('data', onData);
      if (e) { reject(e); return; }
      try {
        const v = JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
        resolve(v as Record<string, unknown>);
      } catch { reject(new Refusal(400, 'Expected JSON')); }
    };
    const onData = (d: Buffer): void => { size += d.length; if (size > BODY_MAX) done(new Refusal(413, 'Too large')); else parts.push(d); };
    req.on('data', onData);
    req.once('end', () => done());
    req.once('error', () => done(new Refusal(400, 'Cut short')));
    req.once('close', () => { if (!req.complete) done(new Refusal(400, 'Cut short')); });
  });
}

const text = (v: unknown): string => (typeof v === 'string' && v.length <= 1024 ? v : '');

/** `now`: the tests' clock. */
export async function startDoor(o: DoorOptions, now: () => number = Date.now): Promise<{ port: number; push: WebPushStore; close(): Promise<void> }> {
  const { origin, host, https } = publicOrigin(o.publicUrl);
  const { log } = o;
  const name = o.name?.trim() || 'Botolo';
  const base = baseHeaders(https);
  const peers = o.peers ?? doorPeers();
  const store = new LoginStore(o.configDir, now, (e) => log.error('door: the login file can’t be read; nobody can sign in', errMsg(e)));
  const limits = new TryLimits(now);
  const ui = new Ui(o.webDir, origin);
  const push = new WebPushStore(o.configDir, origin, log);
  // localhost has one jar for all its ports, and no `__Host-` without HTTPS
  const SESSION = https ? '__Host-door' : `door-${new URL(origin).port || 80}`;
  const KNOWN = `${SESSION}-known`;
  /** what each session has open (sockets, transfers), to end with it */
  const open = new Map<string, Set<(why: string) => void>>();
  /** the authenticator secret offered for the setup token in use, until it is finished */
  let offered: { tokenHash: string; secret: string } | null = null;

  const setCookie = (key: string, value: string, maxAgeMs: number): string =>
    `${key}=${value}; Path=/; Max-Age=${Math.floor(maxAgeMs / 1000)}; HttpOnly; SameSite=Strict${https ? '; Secure' : ''}`;
  const signedInCookies = (s: SignedIn): string[] => [setCookie(SESSION, s.session, SESSION_MAX_MS), setCookie(KNOWN, s.known, KNOWN_MAX_MS)];

  const sessionOf = (req: IncomingMessage): StoredSession | undefined => {
    const id = cookie(req, SESSION);
    return id ? store.session(sha256(id)) : undefined;
  };

  /** Ends what is open for sessions that are over. */
  const sweep = (): void => {
    for (const [hash, enders] of [...open]) {
      if (store.session(hash)) continue;
      open.delete(hash);
      for (const end of enders) end('signed out');
    }
  };
  const hold = (hash: string, end: (why: string) => void): (() => void) => {
    let set = open.get(hash);
    if (!set) open.set(hash, set = new Set());
    set.add(end);
    return () => { set.delete(end); if (!set.size && open.get(hash) === set) open.delete(hash); };
  };

  function send(res: ServerResponse, status: number, headers: Headers, body: string | null, cookies?: string[]): void {
    if (res.headersSent || res.destroyed) { res.destroy(); return; }
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    if (cookies) res.setHeader('set-cookie', cookies);
    // a body nobody read (refused first): the connection goes rather than reading it all
    if (!res.req.complete) res.setHeader('connection', 'close');
    if (body !== null) res.setHeader('content-length', Buffer.byteLength(body));
    res.writeHead(status);
    res.end(res.req.method === 'HEAD' ? undefined : body ?? undefined);
  }
  const json = (res: ServerResponse, status: number, v: unknown, cookies?: string[], headers: Headers = {}): void =>
    send(res, status, { 'content-type': 'application/json', ...headers }, JSON.stringify(v), cookies);
  const html = (res: ServerResponse, body: string): void => send(res, 200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': DOOR_CSP }, body);
  const redirect = (res: ServerResponse, to: string): void => send(res, 302, { location: to }, null);

  /** A try at the login or the setup token, counted; throws when there were too many. */
  const tryOnce = (req: IncomingMessage): (() => void) => {
    const t = limits.take(addressOf(req, peers), store.knownBrowser(cookie(req, KNOWN)));
    if (t.wait) throw new Refusal(429, 'Too many tries. Wait a few minutes and try again.', { 'retry-after': String(t.wait) });
    return t.giveBack;
  };

  /* ---------------------------------------------------------- the login */

  const doorPosts: Record<string, (req: IncomingMessage, res: ServerResponse, body: Record<string, unknown>) => Promise<void> | void> = {
    '/door/setup/begin': async (req, res, body) => {
      const giveBack = tryOnce(req);
      const token = text(body.token);
      if (!store.setupTokenOk(token)) throw new Refusal(403, BAD_TOKEN);
      giveBack();
      const tokenHash = sha256(token);
      // the page opened again shows the same secret: the authenticator may hold it already
      if (offered?.tokenHash !== tokenHash) offered = { tokenHash, secret: newTotpSecret() };
      const { secret } = offered;
      const url = otpauthUrl(secret, name, host);
      json(res, 200, { secret, otpauthUrl: url, qrSvg: await QRCode.toString(url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }) });
    },
    '/door/setup/finish': async (req, res, body) => {
      const giveBack = tryOnce(req);
      const token = text(body.token), password = text(body.password);
      const secret = offered?.tokenHash === sha256(token) ? offered.secret : null;
      if (!secret || !store.setupTokenOk(token)) throw new Refusal(403, BAD_TOKEN);
      const problem = passwordProblem(password);
      if (problem) { giveBack(); throw new Refusal(400, problem); }
      const step = totpStep(secret, text(body.code), now());
      if (step === null) throw new Refusal(400, 'That code isn’t right. Check the clock on your phone and try the next one.');
      const signedIn = store.finishSetup(token, { password: await hashPassword(password), totpSecret: secret, step }, visitor(req, peers));
      if (!signedIn) throw new Refusal(403, BAD_TOKEN);
      offered = null;
      giveBack();
      sweep();
      log.info(`door: the login was set up from ${addressOf(req, peers)}`);
      json(res, 200, { ok: true }, signedInCookies(signedIn));
    },
    '/door/login': async (req, res, body) => {
      const giveBack = tryOnce(req);
      const login = store.login;
      const right = await checkPassword(text(body.password), login?.password);
      const step = totpStep(login?.totpSecret ?? 'A'.repeat(32), text(body.code), now());
      const old = sessionOf(req);
      // both are always looked at, and which one was wrong is never said
      // (a used code is refused before anything is written, so that takes no longer either)
      const signedIn = right && login && step !== null && step > login.lastStep ? store.signIn(login.id, step, visitor(req, peers), old?.hash, store.knownBrowser(cookie(req, KNOWN))) : null;
      if (!signedIn) {
        log.warn(`door: a sign-in was refused from ${addressOf(req, peers)}`);
        throw new Refusal(401, WRONG);
      }
      giveBack();
      sweep();
      log.info(`door: signed in from ${addressOf(req, peers)}`);
      json(res, 200, { ok: true }, signedInCookies(signedIn));
    },
    '/door/logout': (req, res) => {
      const s = sessionOf(req);
      if (s) { store.end(s.hash); sweep(); }
      json(res, 200, { ok: true }, [setCookie(SESSION, '', 0)], { 'clear-site-data': '"cache"' });
    },
    '/door/logout-all': (req, res) => {
      if (!sessionOf(req)) throw new Refusal(401, 'Sign in first');
      store.endAll();
      sweep();
      log.info(`door: signed out everywhere from ${addressOf(req, peers)}`);
      json(res, 200, { ok: true }, [setCookie(SESSION, '', 0), setCookie(KNOWN, '', 0)], { 'clear-site-data': '"cache"' });
    },
    '/door/push/subscribe': (req, res, body) => {
      if (!sessionOf(req)) throw new Refusal(401, 'Sign in first');
      const sub = parseSubscription(body.subscription ?? body);
      if (!sub) throw new Refusal(400, 'Invalid push subscription');
      push.subscribe(sub);
      log.info(`door: web push subscribed (${push.count()} active)`);
      json(res, 200, { ok: true, count: push.count() });
    },
    '/door/push/unsubscribe': (req, res, body) => {
      if (!sessionOf(req)) throw new Refusal(401, 'Sign in first');
      const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
      if (endpoint) push.unsubscribe(endpoint);
      json(res, 200, { ok: true, count: push.count() });
    },
    '/door/push/test': async (req, res) => {
      if (!sessionOf(req)) throw new Refusal(401, 'Sign in first');
      const result = await push.sendAll({ title: name, body: 'Push notifications are working.', url: '/', tag: 'botolo-test' });
      json(res, 200, { ok: result.sent > 0, ...result });
    },
  };

  /* --------------------------------------------------------- every request */

  /** Passes a request on for a session, which ends it when it ends. */
  function forward(req: IncomingMessage, res: ServerResponse, session: StoredSession, path: string, query: URLSearchParams, token: boolean, policy: (a: IncomingMessage) => Headers): void {
    const port = o.gateway.port();
    if (!port) throw new Refusal(503, 'The server is starting. Try again.');
    const q = query.toString();
    const drop = pass(req, res, {
      port, path: q ? `${path}?${q}` : path, policy, ...(token ? { token: o.gateway.ownerToken } : {}),
      warn: (why) => log.warn(`door: ${req.method} ${path} failed`, why),
    }, (status, error) => json(res, status, { error }));
    res.on('close', hold(session.hash, drop));
  }

  const keep = (from: URLSearchParams, names: string[]): URLSearchParams => {
    const out = new URLSearchParams();
    for (const n of names) { const v = from.get(n); if (v !== null) out.set(n, v); }
    return out;
  };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.headers.host?.toLowerCase() !== host) throw new Refusal(421, 'Unknown host');
    const target = req.url ?? '';
    if (!target.startsWith('/') || target.startsWith('//') || target.length > 8192) throw new Refusal(400, 'Bad address');
    let url: URL;
    try { url = new URL(target, origin); } catch { throw new Refusal(400, 'Bad address'); }
    const path = url.pathname;
    const reads = req.method === 'GET' || req.method === 'HEAD';
    if (!reads && req.method !== 'POST') throw new Refusal(405, 'Not allowed', { allow: 'GET, HEAD, POST' });
    const from = req.headers.origin;
    // a form on another site, or a sandboxed page (`null`), never gets to change anything
    if (reads ? from !== undefined && from !== origin : from !== origin) throw new Refusal(403, 'Not from this page');

    if (!reads) {
      const door = Object.prototype.hasOwnProperty.call(doorPosts, path) ? doorPosts[path] : undefined;
      if (door) { await door(req, res, await jsonBody(req)); return; }
      const session = sessionOf(req);
      if (!session) throw new Refusal(401, 'Sign in first');
      store.touch(session.hash);
      if (path !== '/api/files') throw new Refusal(404, 'Not found');
      if (!/^multipart\/form-data\s*;/i.test(req.headers['content-type'] ?? '')) throw new Refusal(415, 'Expected a form');
      if (Number(req.headers['content-length'] ?? 0) > UPLOAD_MAX + UPLOAD_ROOM) throw new Refusal(413, 'That file is too large');
      forward(req, res, session, path, new URLSearchParams(), true, () => ({ 'content-type': 'application/json', 'cache-control': 'no-store' }));
      return;
    }

    const asset = Object.prototype.hasOwnProperty.call(DOOR_ASSETS, path) ? DOOR_ASSETS[path] : undefined;
    if (asset) { send(res, 200, { 'content-type': asset.type, 'cache-control': 'no-cache' }, asset.body); return; }
    if (path === '/sw.js') {
      send(res, 200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache', 'service-worker-allowed': '/', 'content-security-policy': "default-src 'self'; script-src 'self'" }, SW_JS);
      return;
    }
    if (path === '/manifest.webmanifest') {
      send(res, 200, { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'no-cache' }, JSON.stringify({
        name,
        short_name: name,
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#111111',
        theme_color: '#111111',
      }));
      return;
    }
    const session = sessionOf(req);
    if (path === '/door/state') { json(res, 200, { setup: store.setUp, signedIn: !!session, name }); return; }
    if (path === '/login' || path === '/setup') {
      const right = store.setUp ? '/login' : '/setup';
      if (session) redirect(res, '/');
      else if (path !== right) redirect(res, right);
      else html(res, path === '/login' ? loginPage(name) : setupPage(name));
      return;
    }
    const navigating = (req.headers['sec-fetch-mode'] ?? 'navigate') === 'navigate' && (req.headers.accept ?? '').includes('text/html');
    if (!session) {
      if (RETURNS.has(path) && !url.searchParams.has('door')) { html(res, returnPage(name)); return; }
      if (!navigating) throw new Refusal(401, 'Sign in first');
      if (!store.setUp) { redirect(res, '/setup'); return; }
      const back = path === '/' && !url.search ? '' : `?${new URLSearchParams({ next: path + url.search }).toString()}`;
      redirect(res, `/login${back}`);
      return;
    }
    store.touch(session.hash);

    if (path === '/door/sessions') {
      json(res, 200, { sessions: store.sessions().map((s) => ({ id: s.id, current: s.hash === session.hash, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, address: s.address, device: s.device })) });
      return;
    }
    if (path === '/door/push/key') {
      json(res, 200, { publicKey: push.publicKey(), count: push.count() });
      return;
    }
    if (RETURNS.has(path)) {
      forward(req, res, session, path, keep(url.searchParams, ['code', 'state', 'error']), false, () => ({ 'content-type': 'text/html; charset=utf-8', 'content-security-policy': RETURN_CSP, 'cache-control': 'no-store' }));
      return;
    }
    const [, kind, id, more] = path.split('/');
    if (kind === 'files' || kind === 'pages' || kind === 'dashboard-pages') {
      if (!id || !ID.test(id) || more !== undefined) throw new Refusal(404, 'Not found');
      if (RUNNING_DESTS.has(String(req.headers['sec-fetch-dest'] ?? '')) || req.headers['service-worker']) throw new Refusal(403, 'Not as code');
      if (kind === 'files') forward(req, res, session, path, keep(url.searchParams, ['download']), true, (a) => ((a.statusCode ?? 500) < 400 ? fileHeaders(a.headers['content-type']) : {}));
      // these check the page's own viewing key (`v`), so they get no token
      else forward(req, res, session, path, keep(url.searchParams, ['v', 'theme', 'font', 'still', 'at']), false, (a) => ((a.statusCode ?? 500) < 400 ? pageHeaders(a.headers['content-security-policy'] as string | undefined) : {}));
      return;
    }
    // the Marketplace's lists and a bot's file: these addresses of appu.bot alone, each checked as the desktop app checks it
    const slug = /^\/directory\/([a-z0-9-]{1,100})\.appubot$/.exec(path)?.[1];
    if (slug || path === '/bots/index.json' || path === '/skills/index.json') {
      const get: DirectoryFetch = o.directoryFetch ?? ((u, init) => fetch(u, init));
      try {
        send(res, 200, { 'content-type': 'application/json' }, await marketplaceFile(get, path, slug));
      } catch (e) {
        log.warn(`door: ${path} could not be read from appu.bot`, errMsg(e));
        throw new Refusal(502, 'The Marketplace can’t be reached. Try again.');
      }
      return;
    }
    // the rest of the gateway and of the door is no app path: say so instead of answering with the app
    if (/^\/(?:api|door|ws|secure|cloud-pages|telegram)(?:\/|$)/.test(path)) throw new Refusal(404, 'Not found');
    const answer = ui.answer(path, navigating, req.headers['if-none-match']);
    if (!answer) throw new Refusal(404, 'Not found');
    if (!answer.file) { send(res, answer.status, answer.headers, answer.body ?? null); return; }
    for (const [k, v] of Object.entries(answer.headers)) res.setHeader(k, v);
    res.writeHead(200);
    if (req.method === 'HEAD') { res.end(); return; }
    const file = createReadStream(answer.file);
    file.on('error', () => res.destroy());
    res.on('close', () => file.destroy());
    file.pipe(res);
  }

  // an upload may take as long as it moves (`proxy.ts` watches that): only the headers have a deadline here
  const onRequest = (req: IncomingMessage, res: ServerResponse): void => {
    for (const [k, v] of Object.entries(base)) res.setHeader(k, v);
    res.on('error', () => undefined);
    handle(req, res).catch((e: unknown) => {
      if (e instanceof Refusal) { json(res, e.status, { error: e.message }, undefined, e.headers); return; }
      log.error('door: a request failed', errMsg(e));
      json(res, 500, { error: 'Something went wrong. Try again.' });
    });
  };

  const wss = new WebSocketServer({ noServer: true, maxPayload: FRAME_MAX, perMessageDeflate: false, autoPong: false });
  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    socket.on('error', () => socket.destroy());
    const refuse = (line: string): void => { socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
    try {
      if (req.headers.host?.toLowerCase() !== host) { refuse('421 Misdirected Request'); return; }
      if ((req.url ?? '').split('?')[0] !== '/ws') { refuse('404 Not Found'); return; }
      if (req.headers.origin !== origin) { refuse('403 Forbidden'); return; }
      const session = sessionOf(req);
      if (!session) { refuse('401 Unauthorized'); return; }
      const port = o.gateway.port();
      if (!port) { refuse('503 Service Unavailable'); return; }
      store.touch(session.hash);
      wss.handleUpgrade(req, socket, head, (ws) => {
        const end = relay(ws, { port, token: o.gateway.ownerToken, used: () => store.touch(session.hash), warn: (why) => log.debug(`door: socket: ${why}`) });
        ws.on('close', hold(session.hash, (why) => end(SIGNED_OUT_CODE, why)));
      });
    } catch (e) {
      log.error('door: a socket failed', errMsg(e));
      refuse('500 Internal Server Error');
    }
  };

  const strangers = new Set<string>();
  const listen = async (at: string, onPort: number): Promise<Server> => {
    const server = createServer({ headersTimeout: 15_000, requestTimeout: 0, keepAliveTimeout: 125_000 }, onRequest);
    server.on('upgrade', onUpgrade);
    // whoever isn't the proxy is cut off before a word is read
    server.on('connection', (socket) => {
      const peer = plainIp(socket.remoteAddress);
      if (peers.known(peer)) return;
      socket.destroy();
      if (!peer || strangers.has(peer) || strangers.size >= 50) return;
      strangers.add(peer);
      log.warn(`door: cut off ${peer}, which is no proxy of yours. If it is, add it to APPUBOT_DOOR_PROXIES`);
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(onPort, at, () => { server.off('error', reject); resolve(); });
    });
    server.on('error', (e) => log.error('door: server error', errMsg(e)));
    return server;
  };
  const all = !!peers.host && isWildcard(peers.host);
  const servers = [await listen(all ? peers.host! : '127.0.0.1', o.port)];
  const port = (servers[0]!.address() as AddressInfo).port;
  let closing = false;
  let again: NodeJS.Timeout | undefined;
  const listenToo = async (at: string, told = false): Promise<void> => {
    try {
      const server = await listen(at, port);
      if (closing) { server.close(); return; }
      servers.push(server);
      log.info(`door: listening for your proxy on ${at}, port ${port}`);
    } catch (e) {
      if (!told) log.warn(`door: can't listen on ${at}, port ${port} yet; trying on`, errMsg(e));
      if (!closing) { again = setTimeout(() => { void listenToo(at, true); }, LISTEN_AGAIN_MS); again.unref(); }
    }
  };
  if (peers.host && !all) await listenToo(peers.host);
  const saveSeen = (force: boolean): void => { try { store.saveSeen(force); } catch (e) { log.warn('door: could not save the login file', errMsg(e)); } };
  const timer = setInterval(() => { sweep(); saveSeen(false); }, SWEEP_MS);
  timer.unref();
  log.info(`door: ${origin} is served on http://${all ? `${peers.host}, port ` : '127.0.0.1:'}${port}`);

  return {
    port,
    push,
    close: async () => {
      clearInterval(timer);
      saveSeen(true);
      closing = true;
      clearTimeout(again);
      const closed = Promise.all(servers.map((s) => new Promise<void>((r) => s.close(() => r()))));
      for (const ws of wss.clients) ws.close(1001, 'stopping');
      await new Promise((r) => setTimeout(r, wss.clients.size ? 200 : 0));
      for (const ws of wss.clients) ws.terminate();
      for (const s of servers) s.closeAllConnections();
      await closed;
    },
  };
}
