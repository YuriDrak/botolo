/** The web door against a stand-in gateway that writes down what reached it (door.real.test.ts has the real one). */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, request, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket, { WebSocketServer } from 'ws';
import { CONNECT_PEER_HEADER, SECURE_PEER_HEADER } from '@appubot/protocol';
import { STREAM_TAG_HEADER } from '../../main/core/services/connectPhone';
import type { Logger } from '../../main/core/util';
import { createSetupToken, isSetUp, publicOrigin, resetLogin, startDoor } from './index';
import { doorPeers } from './peers';
import { totpCode, TOTP_STEP_MS } from './totp';

const HOST = 'bot.example.com';
const ORIGIN = `https://${HOST}`;
const OWNER = 'owner-token-that-no-browser-may-see';
const PASSWORD = 'correct horse battery';
const MB = 1024 * 1024;

interface Seen { method: string; url: string; headers: IncomingHttpHeaders; bytes: number }
interface Answer { status: number; headers: IncomingHttpHeaders; body: string }

let root: string, gateway: Server, gatewayWs: WebSocketServer, gatewayPort: number;
let seen: Seen[] = [];
let sockets: { headers: IncomingHttpHeaders; frames: string[]; ws: WebSocket; closed?: number }[] = [];
let answer: (url: string) => { status?: number; headers?: Record<string, string>; body?: string } = () => ({});
let logged = '';
let now = Date.now();
let door: Awaited<ReturnType<typeof startDoor>>;
let configDir: string, n = 0;
let secret = '';
/** everything any test got back: the owner's token must be in none of it */
let everything = '';

const note = (m: string, meta?: unknown): void => { logged += `${m} ${JSON.stringify(meta) ?? ''}\n`; };
const log: Logger = { debug: note, info: note, warn: note, error: note };

function ask(path: string, o: { method?: string; headers?: Record<string, string>; body?: string; host?: string } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const r = request({ host: '127.0.0.1', port: door.port, path, method: o.method ?? 'GET', agent: false, headers: { host: o.host ?? HOST, ...o.headers } }, (res) => {
      let body = '';
      res.setEncoding('latin1');
      res.on('data', (d: string) => { body += d; });
      res.on('end', () => { everything += JSON.stringify(res.headers) + body; resolve({ status: res.statusCode!, headers: res.headers, body }); });
      res.on('error', reject);
    });
    r.on('error', reject);
    r.end(o.body);
  });
}
const post = (path: string, body: unknown, headers: Record<string, string> = {}): Promise<Answer> =>
  ask(path, { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
const cookies = (a: Answer): string => (a.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]!).join('; ');
const code = (): string => totpCode(secret, Math.floor(now / TOTP_STEP_MS));
const PAGE = { accept: 'text/html', 'sec-fetch-mode': 'navigate' };

async function setUp(): Promise<string> {
  const { token } = createSetupToken(configDir, now);
  secret = (JSON.parse((await post('/door/setup/begin', { token })).body) as { secret: string }).secret;
  const a = await post('/door/setup/finish', { token, password: PASSWORD, code: code() });
  expect(a.status).toBe(200);
  now += TOTP_STEP_MS;
  return cookies(a);
}
const login = (body: Record<string, string> = {}, headers: Record<string, string> = {}): Promise<Answer> => post('/door/login', { password: PASSWORD, code: code(), ...body }, headers);

function socket(headers: Record<string, string>, path = '/ws'): Promise<{ ws?: WebSocket; status?: number }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${door.port}${path}`, { headers: { host: HOST, origin: ORIGIN, ...headers } });
    ws.on('open', () => resolve({ ws }));
    ws.on('unexpected-response', (_q, r) => { resolve({ status: r.statusCode }); ws.terminate(); });
    ws.on('error', () => undefined);
    ws.on('message', (d) => { everything += (d as Buffer).toString('latin1').slice(0, 10_000); });
  });
}
const closedWith = (ws: WebSocket): Promise<number> => new Promise((r) => ws.on('close', (c) => r(c)));
const message = (ws: WebSocket): Promise<string> => new Promise((r) => ws.once('message', (d) => r((d as Buffer).toString())));
const until = async (ok: () => boolean): Promise<void> => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); expect(ok()).toBe(true); };

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-door-'));
  const web = join(root, 'web');
  mkdirSync(join(web, 'assets'), { recursive: true });
  writeFileSync(join(web, 'web.html'), '<!doctype html><script>let a = 1;</script><script type="module" src="/assets/main-B1x_9aZk.js"></script>');
  writeFileSync(join(web, 'assets', 'main-B1x_9aZk.js'), 'app()');
  writeFileSync(join(web, 'assets', 'ort-threaded.wasm'), 'wasm');
  writeFileSync(join(web, '.env'), 'hidden');
  writeFileSync(join(root, 'outside.txt'), 'outside secret');
  symlinkSync(join(root, 'outside.txt'), join(web, 'assets', 'link.txt'));

  gateway = createServer((req, res) => {
    let bytes = 0;
    req.on('data', (d: Buffer) => { bytes += d.length; });
    req.on('end', () => {
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, bytes });
      const a = answer(req.url!);
      res.writeHead(a.status ?? 200, { 'set-cookie': 'gateway=1', 'x-inside': OWNER, ...a.headers });
      res.end(a.body ?? 'from the gateway');
    });
  });
  gatewayWs = new WebSocketServer({ server: gateway, path: '/ws', autoPong: true });
  gatewayWs.on('connection', (ws, req) => {
    const s: (typeof sockets)[number] = { headers: req.headers, frames: [], ws };
    sockets.push(s);
    ws.on('message', (d, bin) => { const t = (d as Buffer).toString(); s.frames.push(t); if (!bin && t.length < 1000) ws.send(`{"n":${s.frames.length}}`); });
    ws.on('close', (c) => { s.closed = c; });
  });
  await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r));
  gatewayPort = (gateway.address() as AddressInfo).port;
});

beforeEach(async () => {
  await door?.close();
  seen = []; sockets = []; answer = () => ({});
  now = Date.now();
  configDir = join(root, `config-${++n}`);
  door = await startDoor({ port: 0, publicUrl: ORIGIN, webDir: join(root, 'web'), configDir, gateway: { port: () => gatewayPort, ownerToken: OWNER }, log, name: 'My <bots>' }, () => now);
});

afterAll(async () => {
  await door.close();
  gatewayWs.close();
  gateway.closeAllConnections();
  gateway.close();
  rmSync(root, { recursive: true, force: true });
  expect(everything).not.toContain(OWNER);
  expect(logged).not.toContain(OWNER);
  expect(logged).not.toContain(PASSWORD);
});

describe('signed out', () => {
  it('gets the setup page and nothing of the app or the gateway', async () => {
    expect((await ask('/', { headers: PAGE })).headers.location).toBe('/setup');
    expect((await ask('/login', { headers: PAGE })).headers.location).toBe('/setup');
    const page = await ask('/setup', { headers: PAGE });
    expect(page.status).toBe(200);
    expect(page.body).toContain('My &#60;bots&#62;');
    expect(page.headers['content-security-policy']).not.toContain('unsafe');
    expect(page.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(page.headers['strict-transport-security']).toBeTruthy();
    for (const p of ['/assets/main-B1x_9aZk.js', '/files/f_1', '/pages/f_1?v=x', '/door/sessions', '/api/health', '/web.html']) expect((await ask(p)).status, p).toBe(401);
    expect((await post('/api/files', {})).status).toBe(401);
    expect((await post('/door/logout-all', {})).status).toBe(401);
    expect(JSON.parse((await ask('/door/state')).body)).toEqual({ setup: false, signedIn: false, name: 'My <bots>' });
    expect(seen).toEqual([]);
  });

  it('is sent to /login with where it was going, once set up', async () => {
    await setUp();
    expect((await ask('/some/place?a=1', { headers: PAGE })).headers.location).toBe('/login?next=%2Fsome%2Fplace%3Fa%3D1');
    expect((await ask('/setup', { headers: PAGE })).headers.location).toBe('/login');
    expect((await ask('/login', { headers: PAGE })).status).toBe(200);
    for (const a of ['door.css', 'login.js', 'setup.js', 'return.js']) expect((await ask(`/door/assets/${a}`)).status).toBe(200);
    expect((await socket({})).status).toBe(401);
    expect((await socket({ cookie: '__Host-door=made-up' })).status).toBe(401);
  });
});

describe('setup', () => {
  it('needs the token from the terminal, once, in time', async () => {
    expect((await post('/door/setup/begin', { token: 'guess' })).status).toBe(403);
    expect((await post('/door/setup/begin', {})).status).toBe(403);
    const old = createSetupToken(configDir, now).token;
    const { token } = createSetupToken(configDir, now);
    expect((await post('/door/setup/begin', { token: old })).status).toBe(403);
    const begun = JSON.parse((await post('/door/setup/begin', { token })).body) as { secret: string; otpauthUrl: string; qrSvg: string };
    expect(begun.otpauthUrl).toContain(`secret=${begun.secret}`);
    expect(begun.qrSvg).toContain('<svg');
    secret = begun.secret;
    expect(readFileSync(join(configDir, 'door-login.json'), 'utf8')).not.toContain(token);
    now += 31 * 60_000;
    expect((await post('/door/setup/begin', { token })).status).toBe(403);
    expect((await post('/door/setup/finish', { token, password: PASSWORD, code: code() })).status).toBe(403);
    expect(isSetUp(configDir)).toBe(false);
  });

  it('wants a long password and the right code, then uses the token up', async () => {
    const { token } = createSetupToken(configDir, now);
    secret = (JSON.parse((await post('/door/setup/begin', { token })).body) as { secret: string }).secret;
    expect((await post('/door/setup/finish', { token, password: 'short', code: code() })).status).toBe(400);
    expect((await post('/door/setup/finish', { token, password: PASSWORD, code: '12' })).status).toBe(400);
    const both = await Promise.all([1, 2].map(() => post('/door/setup/finish', { token, password: PASSWORD, code: code() })));
    expect(both.map((a) => a.status).sort()).toEqual([200, 403]);
    const set = both.find((a) => a.status === 200)!.headers['set-cookie']![0]!;
    for (const part of ['__Host-door=', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) expect(set).toContain(part);
    expect((await post('/door/setup/finish', { token, password: PASSWORD, code: code() })).status).toBe(403);
    expect((await post('/door/setup/begin', { token })).status).toBe(403);
    expect(isSetUp(configDir)).toBe(true);
    expect(() => createSetupToken(configDir, now)).toThrow(/already set up/);
    expect(statSync(join(configDir, 'door-login.json')).mode & 0o777).toBe(0o600);
    const kept = readFileSync(join(configDir, 'door-login.json'), 'utf8');
    expect(kept).not.toContain(PASSWORD);
    expect(kept).not.toContain(set.split(';')[0]!.split('=')[1]!);
  });
});

describe('login', () => {
  it('says the same for a wrong password, a wrong code and a used code', async () => {
    await setUp();
    const used = code();
    const good = await login();
    expect(good.status).toBe(200);
    expect(JSON.parse((await ask('/door/state', { headers: { cookie: cookies(good) } })).body)).toMatchObject({ setup: true, signedIn: true });
    const reused = await login({ code: used });
    now += TOTP_STEP_MS;
    // the step before the one now still counts for a clock that is off, but not once it was used
    const reusedLater = await login({ code: used });
    const wrongPassword = await login({ password: `${PASSWORD}x` });
    const wrongCode = await login({ code: String((Number(code()) + 1) % 1_000_000).padStart(6, '0') });
    for (const a of [reused, reusedLater, wrongPassword, wrongCode]) {
      expect(a.status).toBe(401);
      expect(a.body).toBe(wrongPassword.body);
      expect(a.headers['set-cookie']).toBeUndefined();
    }
    // the code of a refused try is still good
    expect((await login()).status).toBe(200);
  });

  it('a used code stays used after a restart', async () => {
    await setUp();
    const c = code();
    expect((await login({ code: c })).status).toBe(200);
    await door.close();
    door = await startDoor({ port: 0, publicUrl: ORIGIN, webDir: join(root, 'web'), configDir, gateway: { port: () => gatewayPort, ownerToken: OWNER }, log }, () => now);
    expect((await login({ code: c })).status).toBe(401);
  });

  it('slows guesses down per address and for everyone, never for good, and not for a browser it knows', async () => {
    const mine = await setUp();
    const from = (ip: string, cookie = ''): Promise<Answer> => login({ code: 'x' }, { 'x-forwarded-for': `6.6.6.6, ${ip}`, ...(cookie ? { cookie } : {}) });
    const statuses = await Promise.all(Array.from({ length: 6 }, () => from('9.9.9.9')));
    expect(statuses.map((a) => a.status).sort()).toEqual([401, 401, 401, 401, 401, 429]);
    // only the last hop counts, so a made-up first one is no new address; an IPv6 /64 is one address
    const v6 = await Promise.all(Array.from({ length: 6 }, (_, i) => from(`2001:db8:1:2::${i + 1}`)));
    expect(v6.filter((a) => a.status === 429)).toHaveLength(1);
    const many = await Promise.all(Array.from({ length: 25 }, (_, i) => from(`8.8.4.${i}`)));
    expect(many.filter((a) => a.status === 429)).toHaveLength(5);
    const blocked = await from('7.7.7.7');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await login({}, { 'x-forwarded-for': '7.7.7.7', cookie: mine })).status).toBe(200);
    now += 3 * 60_000;
    expect((await login({}, { 'x-forwarded-for': '9.9.9.9' })).status).toBe(200);
  }, 60_000);

  it('takes small JSON only', async () => {
    expect((await post('/door/login', {}, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await post('/door/login', { password: 'x'.repeat(20_000) })).status).toBe(413);
    expect((await ask('/door/login', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: '[' })).status).toBe(400);
  });
});

describe('Host and Origin', () => {
  it('must be exactly ours', async () => {
    const cookie = await setUp();
    for (const host of ['evil.com', `${HOST}.evil.com`, `${HOST}:8443`, '127.0.0.1', `x.${HOST}`]) {
      expect((await ask('/door/state', { host })).status, host).toBe(421);
      expect((await socket({ cookie, host })).status, host).toBe(421);
    }
    for (const origin of ['https://evil.com', 'null', `http://${HOST}`, `${ORIGIN}.evil.com`]) {
      expect((await post('/door/logout-all', {}, { cookie, origin })).status, origin).toBe(403);
      expect((await post('/door/login', {}, { origin })).status, origin).toBe(403);
      expect((await ask('/files/f_1', { headers: { cookie, origin } })).status, origin).toBe(403);
      expect((await socket({ cookie, origin })).status, origin).toBe(403);
    }
    expect((await ask('/door/logout-all', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' })).status).toBe(403);
    const bare = new WebSocket(`ws://127.0.0.1:${door.port}/ws`, { headers: { host: HOST, cookie } });
    bare.on('error', () => undefined);
    expect(await new Promise((r) => bare.on('unexpected-response', (_q, res) => { r(res.statusCode); bare.terminate(); }))).toBe(403);
    expect(sockets).toEqual([]);
  });

  it('a public address is https, or this computer', () => {
    expect(publicOrigin('https://Bot.Example.com/')).toEqual({ origin: ORIGIN, host: HOST, https: true });
    expect(publicOrigin('http://localhost:7891').https).toBe(false);
    for (const bad of ['http://bot.example.com', 'https://bot.example.com/app', 'https://a:b@bot.example.com', 'ftp://x', 'bot.example.com']) expect(() => publicOrigin(bad), bad).toThrow();
  });

  it('on localhost the cookie works without HTTPS', async () => {
    await door.close();
    door = await startDoor({ port: 0, publicUrl: 'http://localhost:7891', webDir: join(root, 'web'), configDir, gateway: { port: () => gatewayPort, ownerToken: OWNER }, log }, () => now);
    const { token } = createSetupToken(configDir, now);
    const local = (path: string, body: unknown): Promise<Answer> => ask(path, { method: 'POST', host: 'localhost:7891', headers: { origin: 'http://localhost:7891', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    secret = (JSON.parse((await local('/door/setup/begin', { token })).body) as { secret: string }).secret;
    const a = await local('/door/setup/finish', { token, password: PASSWORD, code: code() });
    expect(a.headers['set-cookie']![0]).toMatch(/^door-7891=[^;]+; Path=\/; Max-Age=\d+; HttpOnly; SameSite=Strict$/);
    expect(a.headers['strict-transport-security']).toBeUndefined();
    expect((await ask('/', { host: 'localhost:7891', headers: { ...PAGE, cookie: cookies(a) } })).status).toBe(200);
  });
});

describe('the app', () => {
  it('is served to a signed-in browser, its scripts allowed by hash', async () => {
    const cookie = await setUp();
    const page = await ask('/', { headers: { cookie, ...PAGE } });
    expect(page.status).toBe(200);
    const csp = page.headers['content-security-policy'] as string;
    expect(csp).toContain(`'sha256-${createHash('sha256').update('let a = 1;').digest('base64')}'`);
    expect(/script-src ([^;]*)/.exec(csp)![1]).not.toContain('unsafe-inline');
    expect(page.headers['permissions-policy']).toContain('microphone=(self)');
    expect((await ask('/chats/some-chat', { headers: { cookie, ...PAGE } })).body).toBe(page.body);
    const js = await ask('/assets/main-B1x_9aZk.js', { headers: { cookie } });
    expect(js.headers['content-type']).toContain('text/javascript');
    expect(js.headers['cache-control']).toContain('immutable');
    expect(js.headers['x-content-type-options']).toBe('nosniff');
    const wasm = await ask('/assets/ort-threaded.wasm', { headers: { cookie } });
    expect(wasm.headers['content-type']).toBe('application/wasm');
    expect(wasm.headers['cache-control']).not.toContain('immutable');
    expect((await ask('/assets/ort-threaded.wasm', { headers: { cookie, 'if-none-match': wasm.headers.etag! } })).status).toBe(304);
    expect((await ask('/assets/missing.js', { headers: { cookie, ...PAGE } })).status).toBe(404);
  });

  it('never leaves its folder', async () => {
    const cookie = await setUp();
    for (const p of ['/../outside.txt', '/assets/../../outside.txt', '/%2e%2e/outside.txt', '/assets/%2e%2e%2f%2e%2e%2foutside.txt', '/..%5coutside.txt', '/assets/link.txt', '/.env', '/%00', '/%zz', '//evil.com/x', '/assets']) {
      const a = await ask(p, { headers: { cookie } });
      expect([400, 404], p).toContain(a.status);
      expect(a.body, p).not.toContain('secret');
    }
  });
});

describe('what reaches the gateway', () => {
  it('is a short list', async () => {
    const cookie = await setUp();
    for (const p of ['/api/health', '/api/v1/bots', '/api/link/roots', '/api/files', '/api/pair', '/secure', '/telegram/x', '/cloud-pages/a/b?v=1', '/ws', '/files/', '/files/a/b', '/files/..%2fx', '/door/nothing', '/door/constructor']) {
      expect((await ask(p, { headers: { cookie, ...PAGE } })).status, p).toBe(404);
    }
    for (const p of ['/api/pair', '/api/v1/chat', '/api/link/put', '/api/link/control', '/files/f_1', '/apps/signed-in', '/telegram/x', '/__proto__']) expect((await post(p, {}, { cookie })).status, p).toBe(404);
    expect((await ask('/files/f_1', { method: 'DELETE', headers: { cookie, origin: ORIGIN } })).status).toBe(405);
    expect((await socket({ cookie }, '/secure')).status).toBe(404);
    // dots are resolved before anything is matched: this is the app's own `/`
    expect((await ask('/files/%2e%2e', { headers: { cookie, ...PAGE } })).body).toContain('<!doctype html>');
    expect(seen).toEqual([]);
  });

  it('carries the owner’s token and nothing of the browser’s own', async () => {
    const cookie = await setUp();
    const a = await ask('/files/f_1?token=guess&download=1&other=2', {
      headers: { cookie, authorization: 'Bearer guess', [CONNECT_PEER_HEADER]: '1.2.3.4', [SECURE_PEER_HEADER]: '1.2.3.4', [STREAM_TAG_HEADER]: 't', 'x-forwarded-for': '5.5.5.5', 'x-forwarded-host': 'x', 'cf-connecting-ip': '1.1.1.1', range: 'bytes=1-2' },
    });
    expect(a.status).toBe(200);
    expect(seen[0]!.url).toBe('/files/f_1?download=1');
    expect(seen[0]!.headers).toEqual({ host: `127.0.0.1:${gatewayPort}`, authorization: `Bearer ${OWNER}`, range: 'bytes=1-2', connection: 'close' });
    expect(a.headers['set-cookie']).toBeUndefined();
    expect(a.headers['x-inside']).toBeUndefined();
    // a page has its own key, and no use for the token
    await ask('/pages/p_1?v=key&theme=light&token=guess', { headers: { cookie } });
    expect(seen[1]!.url).toBe('/pages/p_1?v=key&theme=light');
    expect(seen[1]!.headers.authorization).toBeUndefined();
  });

  it('a gateway that refuses or is away is no sign-out', async () => {
    const cookie = await setUp();
    answer = () => ({ status: 401 });
    expect((await ask('/files/f_1', { headers: { cookie } })).status).toBe(502);
    answer = () => ({ status: 302, headers: { location: 'https://evil.com' } });
    const r = await ask('/files/f_1', { headers: { cookie } });
    expect([r.status, r.headers.location]).toEqual([502, undefined]);
    const was = gatewayPort;
    gatewayPort = 1;
    expect((await ask('/files/f_1', { headers: { cookie } })).status).toBe(502);
    gatewayPort = 0;
    expect((await ask('/files/f_1', { headers: { cookie } })).status).toBe(503);
    gatewayPort = was;
  });

  it('streams a large upload without keeping it', async () => {
    const cookie = await setUp();
    const size = 200 * MB;
    const chunk = Buffer.alloc(MB, 7);
    const before = process.memoryUsage().arrayBuffers;
    let peak = 0;
    const status = await new Promise((resolve, reject) => {
      const r = request({ host: '127.0.0.1', port: door.port, path: '/api/files?token=x', method: 'POST', headers: { host: HOST, origin: ORIGIN, cookie, 'content-type': 'multipart/form-data; boundary=x', 'content-length': size } }, (res) => { res.resume(); resolve(res.statusCode); });
      r.on('error', reject);
      void (async () => {
        for (let i = 0; i < size / MB; i++) {
          if (!r.write(chunk)) await new Promise((ok) => r.once('drain', ok));
          peak = Math.max(peak, process.memoryUsage().arrayBuffers - before);
        }
        r.end();
      })();
    });
    expect(status).toBe(200);
    expect(seen[0]).toMatchObject({ url: '/api/files', bytes: size });
    expect(peak).toBeLessThan(120 * MB);
    const tooBig = await new Promise((resolve, reject) => {
      const r = request({ host: '127.0.0.1', port: door.port, path: '/api/files', method: 'POST', headers: { host: HOST, origin: ORIGIN, cookie, 'content-type': 'multipart/form-data; boundary=x', 'content-length': 600 * MB } }, (res) => { res.resume(); resolve(res.statusCode); r.destroy(); });
      r.on('error', reject);
      r.flushHeaders();
    });
    expect(tooBig).toBe(413);
  });
});

describe('what bots made', () => {
  it('can’t act as the app', async () => {
    const cookie = await setUp();
    const file = async (type: string, headers: Record<string, string> = {}): Promise<Answer> => {
      answer = () => ({ headers: { 'content-type': type }, body: '<script>fetch("/door/logout-all")</script>' });
      return ask('/files/f_1', { headers: { cookie, ...headers } });
    };
    for (const type of ['text/html', 'image/svg+xml', 'application/xml', 'text/xml', 'application/xhtml+xml', 'application/pdf', 'text/html; charset=utf-8', 'image/png, text/html', 'nonsense', '']) {
      const a = await file(type);
      expect(a.headers['content-security-policy'], type).toMatch(/; sandbox$/);
      expect(a.headers['x-content-type-options'], type).toBe('nosniff');
    }
    expect((await file('image/png, text/html')).headers['content-type']).toBe('application/octet-stream');
    // the app's own policy allows this origin's scripts: a file is never one
    for (const type of ['text/javascript', 'application/x-javascript', 'application/ecmascript', 'text/css']) expect((await file(type)).headers['content-type'], type).toBe('text/plain; charset=utf-8');
    for (const dest of ['script', 'worker', 'serviceworker', 'style']) expect((await file('text/plain', { 'sec-fetch-dest': dest })).status, dest).toBe(403);
    const png = await file('image/png');
    expect(png.headers['content-type']).toBe('image/png');
    expect(png.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('a page keeps the gateway’s policy, and one that came without a sandbox gets one', async () => {
    const cookie = await setUp();
    const policy = "default-src 'none'; script-src 'unsafe-inline'; sandbox allow-scripts";
    answer = () => ({ headers: { 'content-type': 'text/html', 'content-security-policy': policy } });
    for (const p of ['/pages/p_1?v=k', '/dashboard-pages/d_1?v=k&at=5']) {
      const a = await ask(p, { headers: { cookie } });
      expect(a.headers['content-security-policy'], p).toBe(`${policy}, frame-ancestors 'self'`);
    }
    for (const bad of ['', "script-src 'unsafe-inline'", 'sandbox allow-scripts allow-same-origin', "script-src 'unsafe-inline' sandbox"]) {
      answer = () => ({ headers: { 'content-type': 'text/html', ...(bad ? { 'content-security-policy': bad } : {}) } });
      expect((await ask('/pages/p_1?v=k', { headers: { cookie } })).headers['content-security-policy'], bad).toMatch(/default-src 'none'.*; sandbox, /);
    }
  });
});

describe('an app’s sign-in coming back', () => {
  it('stops at a page that brings the cookie, then goes through', async () => {
    const cookie = await setUp();
    for (const path of ['/apps/signed-in', '/connectors/signed-in', '/imessage/signed-in']) {
      const first = await ask(`${path}?code=c&state=s`, { headers: PAGE });
      expect(first.status).toBe(200);
      expect(first.body).toContain('/door/assets/return.js');
      expect(first.body).not.toContain('code=c');
      expect(first.headers['referrer-policy']).toBe('no-referrer');
      expect(seen).toEqual([]);
      const second = await ask(`${path}?door=1&code=c&state=s&token=x`, { headers: { cookie, ...PAGE } });
      expect(second.headers['content-security-policy']).toContain('sandbox');
      expect(seen[0]!.url).toBe(`${path}?code=c&state=s`);
      expect(seen[0]!.headers.authorization).toBeUndefined();
      // really signed out: to the login, and back here after it
      expect((await ask(`${path}?door=1&code=c&state=s`, { headers: PAGE })).headers.location).toBe(`/login?next=${encodeURIComponent(`${path}?door=1&code=c&state=s`)}`);
      expect(seen).toHaveLength(1);
      seen = [];
    }
  });
});

describe('/ws', () => {
  it('swaps the token in the first frame only, and passes the rest as it is', async () => {
    const cookie = await setUp();
    const { ws } = await socket({ cookie, [CONNECT_PEER_HEADER]: '1.2.3.4', [STREAM_TAG_HEADER]: 't', authorization: 'Bearer x' }, '/ws?token=guess');
    const answers = message(ws!);
    ws!.send('{"type":"connect","token":"dummy","device":{"id":"a"}}');
    ws!.send('{"type":"connect",  "token":"dummy"}');
    ws!.send(Buffer.from([1, 2, 3]));
    expect(await answers).toBe('{"n":1}');
    await until(() => sockets[0]!.frames.length === 3);
    expect(JSON.parse(sockets[0]!.frames[0]!)).toEqual({ type: 'connect', token: OWNER, device: { id: 'a' } });
    expect(sockets[0]!.frames[1]).toBe('{"type":"connect",  "token":"dummy"}');
    for (const h of [CONNECT_PEER_HEADER, STREAM_TAG_HEADER, 'authorization', 'cookie', 'origin']) expect(sockets[0]!.headers[h]).toBeUndefined();
    expect(sockets[0]!.headers.host).toBe(`127.0.0.1:${gatewayPort}`);
    // a ping is answered by the other end, not by the door
    const pong = new Promise((r) => sockets[0]!.ws.once('pong', (d) => r(d.toString())));
    sockets[0]!.ws.ping('beat');
    expect(await pong).toBe('beat');
    const gone = closedWith(ws!);
    sockets[0]!.ws.close(1008, 'revoked');
    expect(await gone).toBe(1008);
  });

  it('closes on a first frame that is no connect frame, and passes a close on', async () => {
    const cookie = await setUp();
    for (const bad of ['hi', '{"type":"req"}', '[]', Buffer.from('{"type":"connect"}'), JSON.stringify({ type: 'connect', x: 'x'.repeat(70_000) })]) {
      const { ws } = await socket({ cookie });
      ws!.send(bad);
      expect(await closedWith(ws!)).toBe(1008);
    }
    await until(() => sockets.every((s) => s.frames.length === 0));
    const { ws } = await socket({ cookie });
    ws!.send('{"type":"connect"}');
    await message(ws!);
    ws!.close(1001);
    await until(() => sockets.at(-1)!.closed === 1001);
  });

  it('a slow browser holds the gateway back instead of filling the door', async () => {
    const cookie = await setUp();
    const { ws } = await socket({ cookie });
    ws!.send('{"type":"connect"}');
    await message(ws!);
    let got = 0;
    ws!.on('message', (d) => { got += (d as Buffer).length; });
    ws!.pause();
    const from = sockets.at(-1)!.ws;
    for (let i = 0; i < 100; i++) from.send(Buffer.alloc(MB));
    await new Promise((r) => setTimeout(r, 500));
    expect(from.bufferedAmount).toBeGreaterThan(50 * MB);
    ws!.resume();
    await until(() => got === 100 * MB);
    ws!.close();
  });

  it('ends with its session: signed out, signed out everywhere, reset elsewhere, unused too long', async () => {
    const cookie = await setUp();
    const joined = async (c: string): Promise<{ ws: WebSocket; gone: Promise<number> }> => {
      const { ws } = await socket({ cookie: c });
      ws!.send('{"type":"connect"}');
      await message(ws!);
      return { ws: ws!, gone: closedWith(ws!) };
    };
    const other = cookies(await login());
    now += TOTP_STEP_MS;
    const mine = await joined(cookie), theirs = await joined(other);
    const list = JSON.parse((await ask('/door/sessions', { headers: { cookie } })).body) as { sessions: { current: boolean }[] };
    expect(list.sessions.map((s) => s.current).sort()).toEqual([false, true]);
    expect((await post('/door/logout', {}, { cookie })).headers['set-cookie']![0]).toContain('Max-Age=0');
    expect(await mine.gone).toBe(4401);
    expect(theirs.ws.readyState).toBe(WebSocket.OPEN);
    expect((await ask('/', { headers: { cookie, ...PAGE } })).status).toBe(302);

    const third = cookies(await login());
    now += TOTP_STEP_MS;
    const more = await joined(third);
    expect((await post('/door/logout-all', {}, { cookie: other })).status).toBe(200);
    expect(await theirs.gone).toBe(4401);
    expect(await more.gone).toBe(4401);
    await until(() => sockets.every((s) => s.closed !== undefined));

    const idle = await joined(cookies(await login()));
    now += 8 * 24 * 60 * 60_000;
    expect(await idle.gone).toBe(4401);

    const last = cookies(await login());
    const reset = await joined(last);
    // as the command line does it, in another process
    const { token } = resetLogin(configDir, now);
    expect(await reset.gone).toBe(4401);
    expect((await socket({ cookie: last })).status).toBe(401);
    expect(JSON.parse((await ask('/door/state', { headers: { cookie: last } })).body)).toMatchObject({ setup: false, signedIn: false });
    expect((await login()).status).toBe(401);
    expect((await post('/door/setup/begin', { token })).status).toBe(200);
  }, 30_000);

  it('a transfer ends with its session too', async () => {
    const cookie = await setUp();
    let aborted = false;
    const r = request({ host: '127.0.0.1', port: door.port, path: '/api/files', method: 'POST', headers: { host: HOST, origin: ORIGIN, cookie, 'content-type': 'multipart/form-data; boundary=x' } });
    r.on('error', () => { aborted = true; });
    r.write('part of it');
    await new Promise((ok) => setTimeout(ok, 100));
    await post('/door/logout-all', {}, { cookie });
    await until(() => aborted);
  });
});

it('a login file that can’t be read lets nobody in', async () => {
  const cookie = await setUp();
  writeFileSync(join(configDir, 'door-login.json'), '{"version":1');
  expect((await ask('/', { headers: { cookie, ...PAGE } })).headers.location).toBe('/setup');
  expect((await login()).status).toBe(401);
  expect((await post('/door/setup/begin', { token: '' })).status).toBe(403);
  const { token } = resetLogin(configDir, now);
  expect((await post('/door/setup/begin', { token })).status).toBe(200);
});

// needs an address of this computer that isn't loopback, as a proxy in a container would come from
const lan = Object.values(networkInterfaces()).flat().find((a) => a && !a.internal && a.family === 'IPv4')?.address;
describe.skipIf(!lan)('a proxy that is not on loopback', () => {
  const start = async (host: string, proxies: string): Promise<void> => {
    await door.close();
    door = await startDoor({ port: 0, peers: doorPeers(host, proxies), publicUrl: ORIGIN, webDir: join(root, 'web'), configDir, gateway: { port: () => gatewayPort, ownerToken: OWNER }, log }, () => now);
  };
  const knock = (host: string, path = '/setup', headers: Record<string, string> = {}, body?: string): Promise<number | string> => new Promise((resolve) => {
    const q = request({ host, port: door.port, path, method: body ? 'POST' : 'GET', agent: false, headers: { host: HOST, ...headers } }, (r) => { r.resume(); resolve(r.statusCode!); });
    q.on('error', (e: NodeJS.ErrnoException) => resolve(e.code ?? 'error'));
    q.end(body);
  });

  it('gets an answer when it is named, and loopback still does', async () => {
    await start(lan!, `${lan}/32`);
    expect([await knock(lan!), await knock('127.0.0.1')]).toEqual([200, 200]);
    // the host is still checked
    expect(await knock(lan!, '/setup', { host: 'evil.example' })).toBe(421);
  });

  it('is cut off when it is not named, on one address or on all, sockets too', async () => {
    for (const host of [lan!, '0.0.0.0']) {
      await start(host, '203.0.113.7');
      expect(await knock(lan!)).toBe('ECONNRESET');
      expect(await knock(lan!, '/ws', { origin: ORIGIN, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'AAAAAAAAAAAAAAAAAAAAAA==' })).toBe('ECONNRESET');
      expect(await knock('127.0.0.1')).toBe(200);
    }
    expect(logged).toContain(`cut off ${lan}`);
  });

  it('is believed about its visitors: guesses count for them, not for the proxy', async () => {
    await start(lan!, lan!);
    const guess = (ip: string) => knock(lan!, '/door/login', { origin: ORIGIN, 'content-type': 'application/json', 'x-forwarded-for': `1.1.1.1, ${ip}` }, JSON.stringify({ password: 'x', code: 'x' }));
    const first = []; for (let i = 0; i < 6; i++) first.push(await guess('9.9.9.1'));
    expect(first.at(-1)).toBe(429);
    expect(await guess('9.9.9.2')).not.toBe(429);
  });

  it('starts on loopback while the other address is not there yet', async () => {
    await start('203.0.113.9', '203.0.113.7');
    expect(await knock('127.0.0.1')).toBe(200);
    expect(logged).toContain("can't listen on 203.0.113.9");
  });
});
