/**
 * Self-hosted Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID ES256 JWT) with zero external dependencies.
 * Keys and browser subscriptions live in `configDir/private/web-push.json` (mode 0600).
 */
import {
  createCipheriv,
  createECDH,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  type JsonWebKey,
  type KeyObject,
} from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from '../../main/core/util';

export interface StoredPushSub {
  endpoint: string;
  p256dh: string;
  auth: string;
  addedAt: number;
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

interface PersistedState {
  publicKey: string;
  privateJwk: JsonWebKey;
  subscriptions: StoredPushSub[];
}

const MAX_SUBS = 20;
const SEND_TIMEOUT_MS = 10_000;
const TTL_SECONDS = 24 * 60 * 60;
const enc = new TextEncoder();

const b64u = (buf: Uint8Array): string => Buffer.from(buf).toString('base64url');
const fromB64u = (str: string): Buffer => Buffer.from(str, 'base64url');

function hkdfExtract(salt: Uint8Array, ikm: Uint8Array): Buffer {
  return createHmac('sha256', salt).update(ikm).digest();
}

function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number): Buffer {
  const out: Buffer[] = [];
  let prev: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  let counter = 1;
  while (Buffer.concat(out).length < length) {
    prev = createHmac('sha256', prk).update(prev).update(info).update(Buffer.from([counter++])).digest();
    out.push(prev);
  }
  return Buffer.concat(out).subarray(0, length);
}

/** RFC 8291 (aes128gcm) content encryption for Web Push. */
export function encryptPushPayload(payload: Buffer, uaPublicKeyB64: string, authSecretB64: string): Buffer {
  const uaPublic = fromB64u(uaPublicKeyB64);
  const authSecret = fromB64u(authSecretB64);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error('Invalid p256dh public key');
  if (authSecret.length !== 16) throw new Error('Invalid auth secret');

  const asEcdh = createECDH('prime256v1');
  asEcdh.generateKeys();
  const asPublic = asEcdh.getPublicKey();
  const ecdhSecret = asEcdh.computeSecret(uaPublic);
  const salt = randomBytes(16);

  const keyInfo = Buffer.concat([enc.encode('WebPush: info\0'), uaPublic, asPublic]);
  const prkKey = hkdfExtract(authSecret, ecdhSecret);
  const ikm = hkdfExpand(prkKey, keyInfo, 32);

  const prk = hkdfExtract(salt, ikm);
  const cek = hkdfExpand(prk, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdfExpand(prk, enc.encode('Content-Encoding: nonce\0'), 12);

  // Single record with final-record delimiter 0x02 (RFC 8188)
  const padded = Buffer.concat([payload, Buffer.from([0x02])]);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(padded), cipher.final(), cipher.getAuthTag()]);

  // Header: salt (16) || rs (4, BE) || idlen (1) || keyid (65 = asPublic)
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096, 0);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, ciphertext]);
}

/** RFC 8292 VAPID ES256 JWT Authorization header value. */
export function buildVapidAuthHeader(endpoint: string, subject: string, publicKeyB64: string, privateKey: KeyObject, nowSec = Math.floor(Date.now() / 1000)): string {
  const aud = new URL(endpoint).origin;
  const header = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud, exp: nowSec + 12 * 3600, sub: subject })));
  const signingInput = `${header}.${claims}`;
  const sig = sign('sha256', Buffer.from(signingInput), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${signingInput}.${b64u(sig)}, k=${publicKeyB64}`;
}

/** Validate a browser PushSubscription payload. */
export function parseSubscription(raw: unknown): StoredPushSub | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof r.endpoint !== 'string' || r.endpoint.length > 2048) return null;
  let u: URL;
  try { u = new URL(r.endpoint); } catch { return null; }
  const isLocal = u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  if (u.protocol !== 'https:' && !isLocal) return null;
  const p256dh = r.keys?.p256dh;
  const auth = r.keys?.auth;
  if (typeof p256dh !== 'string' || typeof auth !== 'string') return null;
  if (!/^[A-Za-z0-9_-]+$/.test(p256dh) || !/^[A-Za-z0-9_-]+$/.test(auth)) return null;
  const pubBuf = fromB64u(p256dh);
  const authBuf = fromB64u(auth);
  if (pubBuf.length !== 65 || pubBuf[0] !== 0x04 || authBuf.length !== 16) return null;
  return { endpoint: r.endpoint, p256dh, auth, addedAt: Date.now() };
}

function generateVapidKeys(): { publicKey: string; privateJwk: JsonWebKey } {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pubDer = publicKey.export({ type: 'spki', format: 'der' });
  // Uncompressed P-256 point is always the last 65 bytes of the SPKI DER encoding
  const rawPub = pubDer.subarray(pubDer.length - 65);
  return {
    publicKey: b64u(rawPub),
    privateJwk: privateKey.export({ format: 'jwk' }),
  };
}

export class WebPushStore {
  private readonly file: string;
  private readonly privateKey: KeyObject;
  private readonly pubKey: string;
  private readonly subject: string;
  private subs: StoredPushSub[];

  constructor(
    configDir: string,
    publicUrl: string,
    private readonly log: Logger,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    const privDir = join(configDir, 'private');
    mkdirSync(privDir, { recursive: true, mode: 0o700 });
    this.file = join(privDir, 'web-push.json');
    this.subject = publicUrl.startsWith('https://') ? publicUrl : 'mailto:admin@localhost';

    let loaded: PersistedState | null = null;
    if (existsSync(this.file)) {
      try {
        const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<PersistedState>;
        if (typeof raw.publicKey === 'string' && raw.privateJwk && Array.isArray(raw.subscriptions)) {
          // Verify key parses cleanly
          createPrivateKey({ key: raw.privateJwk, format: 'jwk' });
          loaded = { publicKey: raw.publicKey, privateJwk: raw.privateJwk, subscriptions: raw.subscriptions };
        }
      } catch (e) {
        log.warn('web-push: could not read saved state, generating fresh keys', String(e));
      }
    }

    if (loaded) {
      this.pubKey = loaded.publicKey;
      this.privateKey = createPrivateKey({ key: loaded.privateJwk, format: 'jwk' });
      this.subs = loaded.subscriptions.filter((s) => typeof s?.endpoint === 'string' && typeof s?.p256dh === 'string' && typeof s?.auth === 'string');
    } else {
      const gen = generateVapidKeys();
      this.pubKey = gen.publicKey;
      this.privateKey = createPrivateKey({ key: gen.privateJwk, format: 'jwk' });
      this.subs = [];
      this.save();
    }
  }

  publicKey(): string { return this.pubKey; }
  count(): number { return this.subs.length; }
  hasEndpoint(endpoint: string): boolean { return this.subs.some((s) => s.endpoint === endpoint); }

  subscribe(sub: StoredPushSub): void {
    const without = this.subs.filter((s) => s.endpoint !== sub.endpoint);
    without.push(sub);
    this.subs = without.slice(-MAX_SUBS);
    this.save();
  }

  unsubscribe(endpoint: string): boolean {
    const before = this.subs.length;
    this.subs = this.subs.filter((s) => s.endpoint !== endpoint);
    if (this.subs.length !== before) { this.save(); return true; }
    return false;
  }

  async sendAll(payload: PushPayload): Promise<{ sent: number; failed: number; removed: number }> {
    if (!this.subs.length) return { sent: 0, failed: 0, removed: 0 };
    const bodyJson = Buffer.from(JSON.stringify({
      title: payload.title.slice(0, 120),
      body: payload.body.slice(0, 400),
      url: payload.url ?? '/',
      ...(payload.tag ? { tag: payload.tag } : {}),
    }), 'utf8');

    const snapshot = [...this.subs];
    const dead = new Set<string>();
    let sent = 0;
    let failed = 0;

    await Promise.all(snapshot.map(async (sub) => {
      try {
        const encrypted = encryptPushPayload(bodyJson, sub.p256dh, sub.auth);
        const authHeader = buildVapidAuthHeader(sub.endpoint, this.subject, this.pubKey, this.privateKey);
        const res = await this.fetchImpl(sub.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Encoding': 'aes128gcm',
            'Content-Length': String(encrypted.length),
            TTL: String(TTL_SECONDS),
            Urgency: 'normal',
            Authorization: authHeader,
          },
          body: new Uint8Array(encrypted),
          signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        });
        if (res.status === 404 || res.status === 410) {
          dead.add(sub.endpoint);
        } else if (res.ok) {
          sent++;
        } else {
          failed++;
          this.log.warn(`web-push: push service returned HTTP ${res.status}`);
        }
      } catch (e) {
        failed++;
        this.log.warn('web-push: send failed', String(e));
      }
    }));

    if (dead.size) {
      this.subs = this.subs.filter((s) => !dead.has(s.endpoint));
      this.save();
    }
    return { sent, failed, removed: dead.size };
  }

  private save(): void {
    const privateJwk = this.privateKey.export({ format: 'jwk' });
    const data: PersistedState = { publicKey: this.pubKey, privateJwk, subscriptions: this.subs };
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    renameSync(tmp, this.file);
    try { chmodSync(this.file, 0o600); } catch { /* ignore */ }
  }
}

/** Public key object helper (exported for tests). */
export function publicKeyFromB64u(pubB64: string): KeyObject {
  const raw = fromB64u(pubB64);
  // SPKI DER header for P-256 uncompressed point
  const spkiPrefix = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex');
  return createPublicKey({ key: Buffer.concat([spkiPrefix, raw]), format: 'der', type: 'spki' });
}
