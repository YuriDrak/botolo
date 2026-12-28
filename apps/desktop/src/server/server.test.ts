import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { browserCandidates } from '../main/core/services/browser/chromium';
import { publicOrigin, serverConfig } from './paths';
import { createRenderer } from './render';
import { createSecretBox, loadKey } from './secretBox';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'botolo-server-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('the server\'s secrets', () => {
  it('opens what it sealed, after a restart too, and never seals the same twice alike', () => {
    const sealed = createSecretBox(loadKey(dir)).encrypt('pässword');
    expect(sealed).not.toContain('pässword');
    expect(createSecretBox(loadKey(dir)).encrypt('pässword')).not.toBe(sealed);
    expect(createSecretBox(loadKey(dir)).decrypt(sealed)).toBe('pässword');
  });

  it('refuses a changed secret, a cut one and another server\'s', () => {
    const box = createSecretBox(loadKey(dir));
    const raw = Buffer.from(box.encrypt('secret'), 'base64');
    raw[raw.length - 1]! ^= 1;
    expect(() => box.decrypt(raw.toString('base64'))).toThrow();
    expect(() => box.decrypt('AAAA')).toThrow();
    expect(() => createSecretBox(loadKey(join(dir, 'other'))).decrypt(box.encrypt('secret'))).toThrow();
  });

  it('keeps the key to its user, and never replaces a damaged one', () => {
    loadKey(dir);
    expect(statSync(join(dir, 'secret.key')).mode & 0o777).toBe(0o600);
    writeFileSync(join(dir, 'secret.key'), 'broken');
    expect(() => loadKey(dir)).toThrow(/not a valid key/);
  });
});

describe('the server\'s folders', () => {
  it('keeps data and config apart, and takes the service\'s', () => {
    const c = serverConfig({}, '/opt/x/apps/desktop/out/server', '/home/ada');
    expect(c.paths.dataDir).toBe('/home/ada/.local/share/botolo');
    expect(c.configDir).toBe('/home/ada/.config/botolo');
    expect(c.paths.bridgePath).toBe('/opt/x/apps/desktop/out/server/bridge.mjs');
    expect(serverConfig({ APPUBOT_DATA_DIR: '/var/lib/a', APPUBOT_PORT: '8001' }, '/o', '/h')).toMatchObject({ gatewayPort: 8001, paths: { dataDir: '/var/lib/a', filesDir: '/var/lib/a/files' } });
  });

  it('takes the web page\'s address over https, or on this computer alone', () => {
    expect(publicOrigin('https://bots.example.com/')).toBe('https://bots.example.com');
    expect(serverConfig({ APPUBOT_DOOR_PORT: '9000' }, '/o', '/h').publicUrl).toBe('http://localhost:9000');
    for (const u of ['http://bots.example.com', 'https://bots.example.com/app', 'https://a:b@bots.example.com', 'bots.example.com', 'http://localhost.evil.com']) expect(() => publicOrigin(u), u).toThrow(/APPUBOT_PUBLIC_URL/);
  });

  it('refuses a port that is none', () => {
    for (const p of ['abc', '0', '70000', '1.5']) expect(() => serverConfig({ APPUBOT_PORT: p }, '/o', '/h')).toThrow(/APPUBOT_PORT/);
  });

  it('listens on this computer alone unless told of a proxy, and then believes that one only', () => {
    const peers = (host?: string, proxies?: string) => serverConfig({ APPUBOT_DOOR_HOST: host, APPUBOT_DOOR_PROXIES: proxies }, '/o', '/h').doorPeers;
    expect(peers().host).toBeUndefined();
    expect(peers('127.0.0.1').host).toBeUndefined();
    expect([peers().known('127.0.0.1'), peers().known('::ffff:127.0.0.1'), peers().known('172.18.0.3'), peers().known('')]).toEqual([true, true, false, false]);
    const p = peers('172.18.0.1', '172.18.0.0/16, 192.168.1.5 fd00:1::/64');
    expect(p.host).toBe('172.18.0.1');
    expect(['172.18.9.9', '::ffff:172.18.0.3', '192.168.1.5', 'fd00:1::7', '127.0.0.1'].map((ip) => p.known(ip))).toEqual([true, true, true, true, true]);
    expect(['172.19.0.1', '192.168.1.6', 'fd00:2::7', '8.8.8.8', 'nonsense'].map((ip) => p.known(ip))).toEqual([false, false, false, false, false]);
    // as the guide's command prints it: a container's address with its network's width
    expect(peers('172.18.0.1', '172.18.0.3/16').known('172.18.200.1')).toBe(true);
    expect(() => peers('172.18.0.1')).toThrow(/APPUBOT_DOOR_PROXIES/);
    expect(() => peers('0.0.0.0', ' ')).toThrow(/APPUBOT_DOOR_PROXIES/);
    expect(() => peers('my-server', '10.0.0.1')).toThrow(/APPUBOT_DOOR_HOST/);
    for (const bad of ['0.0.0.0/0', '::/0', '10.0.0.0/33', '10.0.0.0/', 'npm', '10.0.0.1/x', '10.0.0']) expect(() => peers('10.0.0.2', bad), bad).toThrow(/APPUBOT_DOOR_PROXIES/);
  });
});

// needs a Chromium on this computer (the server downloads one where there is none)
const chromium = process.env.APPUBOT_BROWSER_PATH || browserCandidates()[0];
describe.skipIf(!chromium || !existsSync(chromium))('documents without a screen', () => {
  const render = () => createRenderer({ dataDir: dir, log: () => undefined });

  it('prints a PDF', async () => {
    const pdf = Buffer.from(await render().printPdf('<h1>Report</h1>', { landscape: false }));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  }, 60_000);

  it('draws an SVG as a PNG at twice the size, and as a JPEG', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"/></svg>';
    const png = Buffer.from(await render().svgToPng(svg, 100, 50));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([200, 100]);
    const jpg = Buffer.from(await render().svgToJpeg(svg, 64));
    expect(jpg.subarray(0, 2).toString('hex')).toBe('ffd8');
  }, 60_000);
});
