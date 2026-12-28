/** The Marketplace through the door: appu.bot's fixed addresses, only for who is signed in, and only what its schema lets by. */
import { afterAll, beforeAll, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseDirectoryIndex, parseSkillsIndex } from '@appubot/protocol';
import { LoginStore } from './loginStore';
import { createSetupToken, startDoor } from './index';

const asked: string[] = [];
let answers: Record<string, unknown> = {};
let dir: string, door: Awaited<ReturnType<typeof startDoor>>, cookie: string;
const log = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };

const get = (path: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> => new Promise((resolve, reject) => {
  request({ host: '127.0.0.1', port: door.port, path, agent: false, headers: { host: 'bot.example.com', ...headers } }, (res) => {
    let body = '';
    res.on('data', (d) => { body += d; });
    res.on('end', () => resolve({ status: res.statusCode!, body }));
  }).on('error', reject).end();
});

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'door-market-'));
  const { token } = createSetupToken(dir);
  const store = new LoginStore(dir, Date.now, () => undefined);
  const s = store.finishSetup(token, { password: { N: 2, r: 1, p: 1, salt: '', hash: '' }, totpSecret: 'A'.repeat(32), step: 1 }, { address: '127.0.0.1', device: '' })!;
  cookie = `__Host-door=${s.session}`;
  door = await startDoor({
    port: 0, publicUrl: 'https://bot.example.com', webDir: dir, configDir: dir, gateway: { port: () => 1, ownerToken: 'x' }, log,
    directoryFetch: async (url) => { asked.push(url); return url in answers ? Response.json(answers[url]) : new Response('no', { status: 404 }); },
  });
});
afterAll(async () => { await door.close(); rmSync(dir, { recursive: true, force: true }); });

it('gives the lists to a signed-in browser alone, in the shape the page reads', async () => {
  answers = { 'https://appu.bot/bots/index.json': { version: 1, bots: [] }, 'https://appu.bot/skills/index.json': { version: 1, skills: [] } };
  expect((await get('/bots/index.json')).status).toBe(401);
  expect(asked).toEqual([]);
  const bots = await get('/bots/index.json', { cookie });
  const skills = await get('/skills/index.json', { cookie });
  expect([bots.status, skills.status]).toEqual([200, 200]);
  expect(() => parseDirectoryIndex(JSON.parse(bots.body))).not.toThrow();
  expect(() => parseSkillsIndex(JSON.parse(skills.body))).not.toThrow();
});

it('asks appu.bot for nothing else, and passes on nothing its schema refuses', async () => {
  asked.length = 0;
  for (const p of ['/directory/../secret.appubot', '/directory/a%2f..%2fb.appubot', '/directory/a.json', '/bots/other.json']) expect((await get(p, { cookie })).status, p).toBe(404);
  expect(asked).toEqual([]);
  answers = { 'https://appu.bot/directory/x-bot.appubot': { evil: '<script>' } };
  const r = await get('/directory/x-bot.appubot', { cookie });
  expect(r.status).toBe(502);
  expect(r.body).not.toContain('script');
  expect(asked).toEqual(['https://appu.bot/directory/x-bot.appubot']);
});
