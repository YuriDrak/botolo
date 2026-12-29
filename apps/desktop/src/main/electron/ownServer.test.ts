/** The person's own server (electron/ownServer.ts): its address, the check, the kept choice, and what its page may do. */
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { atMost, checkServer, cleanName, downloadName, mayDownload, mayUse, onServer, originOf, partitionOf, readChoice, saveChoice, whereTo, whyFailed } from './ownServer';

const BOT = 'https://bot.example.com';

describe('originOf', () => {
  it.each([
    ['bot.example.com', BOT],
    ['  Bot.Example.com/chat?x=1#y ', BOT],
    ['https://bot.example.com:443/', BOT],
    ['bot.example.com:8443', 'https://bot.example.com:8443'],
    ['https://192.168.1.4:8443', 'https://192.168.1.4:8443'],
    ['localhost:4800', 'http://localhost:4800'],
    ['localhost', 'http://localhost'],
    ['https://localhost:4800', 'https://localhost:4800'],
    ['bücher.example', 'https://xn--bcher-kva.example'],
  ])('reads %s', (typed, origin) => { expect(originOf(typed)).toBe(origin); });

  it.each([
    '', '   ', 'bot', 'https://bot', '123456', 'https://2130706433', 'http://bot.example.com', 'http://127.0.0.1:80', 'http://localhost.evil.example',
    'https://me@bot.example.com', 'https://me:pw@bot.example.com', 'bot.example.com@evil.example', 'bot.example.com\\@evil.example', 'bot example.com',
    'ftp://bot.example.com', 'file:///etc/passwd.txt', 'javascript:alert(1.5)', 'mailto:me@bot.example.com', 'https:///bot.example.com', 'bot%2eexample.com',
    'bot.example.com:99999', '.', '..', `${'a'.repeat(3000)}.com`,
  ])('refuses %j', (typed) => { expect(originOf(typed)).toBeNull(); });
});

describe('checkServer', () => {
  let server: Server | null = null;
  afterEach(() => { server?.closeAllConnections(); server?.close(); server = null; });
  const serve = async (answer: RequestListener): Promise<string> => {
    server = createServer(answer);
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    return `localhost:${(server.address() as AddressInfo).port}`;
  };
  const says = (body: string, status = 200, type = 'application/json'): RequestListener => (_req, res) => { res.writeHead(status, { 'content-type': type }); res.end(body); };

  it('finds a server by what its door says, asking for nothing else', async () => {
    const asked: string[] = [];
    const at = await serve((req, res) => { asked.push(`${req.method} ${req.url} ${req.headers.cookie ?? '-'}`); says(JSON.stringify({ setup: true, signedIn: false, name: ' My\n\u202ebots ' }))(req, res); });
    expect(await checkServer(`${at}/some/page`, fetch)).toEqual({ ok: true, origin: `http://${at}`, name: 'My bots' });
    expect(asked).toEqual(['GET /door/state -']);
  });
  it('takes nothing else for one', async () => {
    const other = { ok: false, why: 'other' };
    for (const answer of [
      says('<html>', 200, 'text/html'), says('{"setup":true,"signedIn":false}', 200, 'text/plain'), says('null'), says('{'), says('{"setup":true}'), says('{"setup":"yes","signedIn":false}'),
      says('{"error":"no"}', 404), says('{}', 500), says(JSON.stringify({ setup: true, signedIn: true, name: 'x'.repeat(20_000) })),
    ]) {
      expect(await checkServer(await serve(answer), fetch)).toEqual(other);
      server?.close();
    }
  });
  it('follows no redirect', async () => {
    let followed = false;
    const at = await serve((req, res) => {
      if (req.url === '/door/state') { res.writeHead(302, { location: '/elsewhere' }); res.end(); return; }
      followed = true;
      says('{"setup":true,"signedIn":true}')(req, res);
    });
    expect(await checkServer(at, fetch)).toEqual({ ok: false, why: 'other' });
    expect(followed).toBe(false);
  });
  it('says a server is off: nothing there, only its proxy, or no end to its answer', async () => {
    const off = { ok: false, why: 'unreachable' };
    expect(await checkServer(await serve(says('bad gateway', 502, 'text/html')), fetch)).toEqual(off);
    server?.close();
    expect(await checkServer(await serve(() => undefined), fetch, 100)).toEqual(off);
    server?.closeAllConnections(); server?.close();
    const drip = await serve((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{'); });
    expect(await checkServer(drip, fetch, 100)).toEqual(off);
    server?.closeAllConnections(); server?.close();
    expect(await checkServer(drip, fetch)).toEqual(off);
  });
  it('asks nothing of what is no address, and knows a bad certificate', async () => {
    expect(await checkServer('http://bot.example.com', () => { throw new Error('asked'); })).toEqual({ ok: false, why: 'address' });
    expect(await checkServer(BOT, () => Promise.reject(new Error('net::ERR_CERT_AUTHORITY_INVALID')))).toEqual({ ok: false, why: 'certificate' });
  });
  it('reads Chromium’s and Node’s words', () => {
    expect(whyFailed({ message: 'ERR_CERT_DATE_INVALID' })).toBe('certificate');
    expect(whyFailed({ message: 'fetch failed', cause: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' } })).toBe('certificate');
    expect(whyFailed({ message: 'ERR_SSL_VERSION_OR_CIPHER_MISMATCH' })).toBe('certificate');
    expect(whyFailed({ message: 'ERR_NAME_NOT_RESOLVED' })).toBe('unreachable');
    expect(whyFailed({ message: 'ERR_TOO_MANY_REDIRECTS' })).toBe('other');
    expect(whyFailed(undefined)).toBe('unreachable');
  });
  it('shows a name in one short line, else the address', () => {
    expect(cleanName('x'.repeat(200), BOT)).toHaveLength(60);
    expect(cleanName('\u200b\u0007', BOT)).toBe('bot.example.com');
    expect(cleanName(7, BOT)).toBe('bot.example.com');
  });
});

describe('the kept choice', () => {
  const dir = mkdtempSync(join(tmpdir(), 'own-server-'));
  afterEach(() => { for (const f of readdirSync(dir)) rmSync(join(dir, f), { recursive: true }); });
  const none = { last: null, use: 'computer' };

  it('comes back as it was kept, and leaves nothing beside it', () => {
    expect(readChoice(dir)).toEqual(none);
    saveChoice(dir, { last: BOT, use: 'server' });
    expect(readChoice(dir)).toEqual({ last: BOT, use: 'server' });
    saveChoice(dir, { last: BOT, use: 'computer' });
    expect(readChoice(dir)).toEqual({ last: BOT, use: 'computer' });
    expect(readdirSync(dir)).toEqual(['own-server.json']);
    expect(readFileSync(join(dir, 'own-server.json'), 'utf8')).toContain(BOT);
  });
  it('is this computer when the file is broken or names no server', () => {
    for (const text of ['', '{', 'null', '[]', '{"use":"server"}', '{"use":"server","last":7}', '{"use":"server","last":"http://bot.example.com"}', '{"use":"server","last":"file:///x.y"}']) {
      writeFileSync(join(dir, 'own-server.json'), text);
      expect(readChoice(dir), text).toEqual(none);
    }
    writeFileSync(join(dir, 'own-server.json'), JSON.stringify({ last: BOT, use: 'else' }));
    expect(readChoice(dir)).toEqual({ last: BOT, use: 'computer' });
  });
  it('gives each server a session of its own', () => {
    expect(partitionOf(BOT)).toMatch(/^persist:own-server-[0-9a-f]{16}$/);
    expect(partitionOf(BOT)).not.toBe(partitionOf(`${BOT}:8443`));
  });
});

describe('what its page may do', () => {
  it('stays on exactly its origin', () => {
    expect(whereTo(`${BOT}/files/a?download=1`, BOT)).toBe('here');
    for (const url of ['http://bot.example.com/', `${BOT}:8443/`, `${BOT}.evil.example/`, 'https://bot.example.com@evil.example/', 'https://x@bot.example.com/', 'https://example.com/', 'mailto:a@b.c']) expect(whereTo(url, BOT), url).toBe('outside');
    for (const url of [`blob:${BOT}/1`, 'about:blank', 'data:text/html,x', 'javascript:alert(1)', 'file:///etc/passwd', 'appubot://cloud/x', 'ms-settings:x', 'smb://x/y', 'x', '']) expect(whereTo(url, BOT), url).toBe('nowhere');
    expect(onServer(`blob:${BOT}/1`, BOT)).toBe(false);
  });
  it('is allowed little, in its own frame alone', () => {
    const ask = (permission: string, more: object = {}) => mayUse({ permission, url: `${BOT}/`, mainFrame: true, ...more }, BOT);
    for (const p of ['notifications', 'clipboard-sanitized-write', 'fullscreen']) expect(ask(p), p).toBe(true);
    for (const p of ['clipboard-read', 'geolocation', 'display-capture', 'openExternal', 'hid', 'usb', 'serial', 'midi', 'fileSystem', 'pointerLock', 'unknown']) expect(ask(p), p).toBe(false);
    expect(ask('media', { media: ['audio'] })).toBe(true);
    for (const media of [undefined, [], ['video'], ['audio', 'video'], ['unknown']]) expect(ask('media', { media }), String(media)).toBe(false);
    expect(ask('notifications', { mainFrame: false })).toBe(false);
    for (const url of ['https://example.com/', '', undefined, 'null', `blob:${BOT}/1`]) expect(ask('notifications', { url }), String(url)).toBe(false);
    // Chromium gives an origin with a slash, or without
    expect(ask('notifications', { url: BOT })).toBe(true);
  });
  it('downloads its own files and what it made itself', () => {
    for (const chain of [[`${BOT}/files/a`], [`blob:${BOT}/1`], ['data:text/plain,x']]) expect(mayDownload(chain, BOT), chain[0]).toBe(true);
    for (const chain of [[], ['https://example.com/a'], [`${BOT}/a`, 'https://example.com/a'], ['blob:https://example.com/1'], ['blob:null/1'], ['file:///a']]) expect(mayDownload(chain, BOT), String(chain)).toBe(false);
  });
  it('names a download without a path in it', () => {
    expect(downloadName('report.pdf')).toBe('report.pdf');
    expect(downloadName('../../.bashrc')).toBe('bashrc');
    expect(downloadName('..\\..\\a:b\u202e.txt')).toBe('a_b_.txt');
    expect(downloadName('..')).toBe('download');
    expect(downloadName(`${'x'.repeat(400)}.tar`)).toBe(`${'x'.repeat(150)}.tar`);
  });
  it('opens only so many at a time', () => {
    let now = 0;
    const may = atMost(2, 1000, () => now);
    expect([may(), may(), may()]).toEqual([true, true, false]);
    now = 1000;
    expect(may()).toBe(true);
  });
});
