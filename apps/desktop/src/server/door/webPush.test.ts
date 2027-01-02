import { createDecipheriv, createECDH, createHmac, randomBytes, verify } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WebPushStore,
  buildVapidAuthHeader,
  encryptPushPayload,
  parseSubscription,
  publicKeyFromB64u,
} from './webPush';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
const dirs: string[] = [];
const makeDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'botolo-webpush-'));
  dirs.push(d);
  return d;
};
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

function hkdf(salt: Buffer, ikm: Buffer, info: Buffer, len: number): Buffer {
  const prk = createHmac('sha256', salt).update(ikm).digest();
  return createHmac('sha256', prk).update(info).update(Buffer.from([1])).digest().subarray(0, len);
}

function decryptAes128Gcm(packet: Buffer, uaEcdh: ReturnType<typeof createECDH>, authSecret: Buffer): Buffer {
  const salt = packet.subarray(0, 16);
  const idlen = packet[20]!;
  const asPublic = packet.subarray(21, 21 + idlen);
  const body = packet.subarray(21 + idlen);
  const ecdhSecret = uaEcdh.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaEcdh.getPublicKey(), asPublic]);
  const ikm = hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const tag = body.subarray(body.length - 16);
  const ct = body.subarray(0, body.length - 16);
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ct), decipher.final()]);
  expect(plain[plain.length - 1]).toBe(0x02);
  return plain.subarray(0, plain.length - 1);
}

describe('webPush', () => {
  it('encrypts payloads per RFC 8291 aes128gcm and round-trips cleanly', () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = randomBytes(16);
    const msg = Buffer.from(JSON.stringify({ title: 'Botolo', body: 'Hello from your bot' }), 'utf8');
    const packet = encryptPushPayload(msg, ua.getPublicKey().toString('base64url'), auth.toString('base64url'));
    const decrypted = decryptAes128Gcm(packet, ua, auth);
    expect(decrypted.toString('utf8')).toBe(msg.toString('utf8'));
  });

  it('persists VAPID keys and subscriptions across restarts', () => {
    const dir = makeDir();
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = randomBytes(16);
    const sub = parseSubscription({
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
      keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') },
    });
    expect(sub).not.toBeNull();

    const s1 = new WebPushStore(dir, 'https://bot.example.com', log);
    const key = s1.publicKey();
    s1.subscribe(sub!);
    expect(s1.count()).toBe(1);

    const s2 = new WebPushStore(dir, 'https://bot.example.com', log);
    expect(s2.publicKey()).toBe(key);
    expect(s2.count()).toBe(1);
    expect(s2.hasEndpoint(sub!.endpoint)).toBe(true);
  });

  it('signs valid ES256 VAPID Authorization headers', () => {
    const dir = makeDir();
    const store = new WebPushStore(dir, 'https://bot.example.com', log);
    const pubKeyObj = publicKeyFromB64u(store.publicKey());
    const authHeader = buildVapidAuthHeader(
      'https://fcm.googleapis.com/fcm/send/xyz',
      'https://bot.example.com',
      store.publicKey(),
      (store as unknown as { privateKey: Parameters<typeof buildVapidAuthHeader>[3] }).privateKey,
      1700000000,
    );
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(authHeader);
    expect(m).not.toBeNull();
    const [h, p, sig] = m![1]!.split('.');
    const claims = JSON.parse(Buffer.from(p!, 'base64url').toString('utf8')) as { aud: string; sub: string; exp: number };
    expect(claims.aud).toBe('https://fcm.googleapis.com');
    expect(claims.sub).toBe('https://bot.example.com');
    expect(verify('sha256', Buffer.from(`${h}.${p}`), { key: pubKeyObj, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig!, 'base64url'))).toBe(true);
  });

  it('prunes subscriptions returning HTTP 410 Gone', async () => {
    const dir = makeDir();
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const sub = parseSubscription({
      endpoint: 'https://fcm.googleapis.com/fcm/send/gone',
      keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') },
    })!;
    const fetchMock = vi.fn(async () => new Response('', { status: 410 }));
    const store = new WebPushStore(dir, 'https://bot.example.com', log, fetchMock as unknown as typeof fetch);
    store.subscribe(sub);
    const res = await store.sendAll({ title: 'Hi', body: 'Test' });
    expect(res).toEqual({ sent: 0, failed: 0, removed: 1 });
    expect(store.count()).toBe(0);
  });

  it('rejects non-HTTPS endpoints and invalid key lengths', () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    expect(parseSubscription({ endpoint: 'http://evil.example/push', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } })).toBeNull();
    expect(parseSubscription({ endpoint: 'https://fcm.googleapis.com/fcm/send/a', keys: { p256dh: 'short', auth: randomBytes(16).toString('base64url') } })).toBeNull();
  });
});
