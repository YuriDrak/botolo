/** The web door in front of the real gateway: the app's own client, files, ranges, uploads and a bot's page. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { GatewayClient } from '@appubot/client';
import { createCore, type Core } from '../../main/core/app';
import { FakeRuntime } from '../../main/core/testing/fakeRuntime';
import { silentLogger } from '../../main/core/util';
import { createSetupToken, startDoor } from './index';
import { totpCode } from './totp';

let root: string, core: Core, door: Awaited<ReturnType<typeof startDoor>>, base: string, cookie: string;
const now = Date.now();

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-door-real-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  await core.start();
  mkdirSync(join(root, 'web'));
  writeFileSync(join(root, 'web', 'index.html'), '<!doctype html>app');
  const configDir = join(root, 'config');
  const { createServer } = await import('node:net');
  // the public address names the port, so one is picked first
  const port = await new Promise<number>((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => r(p)); }); });
  base = `http://127.0.0.1:${port}`;
  door = await startDoor({ port, publicUrl: base, webDir: join(root, 'web'), configDir, gateway: { port: () => core.gateway.port, ownerToken: core.ownerToken }, log: silentLogger }, () => now);
  const post = (path: string, body: unknown): Promise<Response> => fetch(base + path, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const { token } = createSetupToken(configDir, now);
  const { secret } = await (await post('/door/setup/begin', { token })).json() as { secret: string };
  const done = await post('/door/setup/finish', { token, password: 'a long enough one', code: totpCode(secret, Math.floor(now / 30_000)) });
  cookie = done.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
});

afterAll(async () => {
  await door?.close();
  await core?.stop();
  rmSync(root, { recursive: true, force: true });
});

const get = (path: string, headers: Record<string, string> = {}): Promise<Response> => fetch(base + path, { headers: { cookie, ...headers } });
async function upload(name: string, type: string, body: string): Promise<{ id: string; url: string }> {
  const form = new FormData();
  form.set('file', new Blob([body], { type }), name);
  const r = await fetch(`${base}/api/files`, { method: 'POST', headers: { cookie, origin: base }, body: form });
  expect(r.status).toBe(200);
  return await r.json() as { id: string; url: string };
}

it('the app’s client signs in with a made-up token and is the owner', async () => {
  const frames: string[] = [];
  class Browser extends WebSocket {
    constructor(url: string) { super(url, { headers: { cookie, origin: base } }); this.on('message', (d) => frames.push(d.toString())); }
  }
  const c = new GatewayClient({ baseUrl: base, token: 'session', device: { id: 'web', name: 'web', platform: 'desktop' }, WebSocketImpl: Browser as unknown as typeof globalThis.WebSocket, callTimeoutMs: 10_000 });
  await new Promise<void>((resolve, reject) => {
    c.onState((s, e) => { if (s === 'connected') resolve(); if (s === 'unauthorized') reject(new Error(e)); });
    c.connect();
  });
  const settings = await c.call('settings.get', {});
  expect(settings).toBeTruthy();
  expect(JSON.parse(frames[0]!)).toMatchObject({ type: 'hello', ok: true, role: 'owner' });
  expect(frames.join('')).not.toContain(core.ownerToken);
  // the address the client makes for a picture, with its made-up token on it
  const file = await upload('a.txt', 'text/plain', '0123456789');
  expect(await (await get(c.fileUrl(file).slice(base.length))).text()).toBe('0123456789');
  c.close();
});

it('files come whole or in part', async () => {
  const f = await upload('a.txt', 'text/plain', '0123456789');
  const part = await get(`/files/${f.id}`, { range: 'bytes=2-4' });
  expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([206, 'bytes 2-4/10', '234']);
  expect((await get(`/files/${f.id}`, { range: 'bytes=50-' })).status).toBe(416);
  const saved = await get(`/files/${f.id}?download=1`);
  expect(saved.headers.get('content-disposition')).toContain('attachment');
  expect((await get('/files/none')).status).toBe(404);
  expect((await fetch(`${base}/files/${f.id}`)).status).toBe(401);
});

it('a hostile page of a bot’s is boxed in, as a file and as a page', async () => {
  const f = await upload('evil.html', 'text/html', '<script>fetch("/door/logout-all",{method:"POST"})</script>');
  expect((await get(`/files/${f.id}`)).headers.get('content-security-policy')).toMatch(/default-src 'none'.*; sandbox$/);
  const page = await get(`/pages/${f.id}?v=${core.services.files.pageViewKey(f.id)}&theme=light`);
  expect(page.status).toBe(200);
  expect(page.headers.get('content-security-policy')).toMatch(/connect-src 'none'.*sandbox allow-scripts, frame-ancestors 'self'$/);
  expect((await get(`/pages/${f.id}?v=wrong`)).status).toBe(404);
});

it('a sign-in return that no sign-in here is waiting for says so', async () => {
  for (const p of ['/apps/signed-in', '/connectors/signed-in', '/imessage/signed-in']) {
    const r = await get(`${p}?code=x&state=unknown`);
    expect(r.status, p).toBe(200);
    expect(await r.text(), p).not.toContain(core.ownerToken);
  }
});
