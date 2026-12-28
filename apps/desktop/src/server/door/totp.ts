/** Codes from an authenticator app (RFC 6238: SHA-1, 6 digits, 30 seconds, what every such app assumes). */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP_STEP_MS = 30_000;

export function base32(bytes: Uint8Array): string {
  let out = '', bits = 0, value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) { bits -= 5; out += ALPHABET[(value >>> bits) & 31]; }
    value &= (1 << bits) - 1;
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}

export function unbase32(text: string): Buffer {
  const out: number[] = [];
  let bits = 0, value = 0;
  for (const ch of text) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) throw new Error('not base32');
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >>> bits) & 255); }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

/** 160 random bits, as RFC 4226 asks for. */
export const newTotpSecret = (): string => base32(randomBytes(20));

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', unbase32(secret)).update(counter).digest();
  return String((mac.readUInt32BE(mac[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/**
 * The step `code` belongs to (this one or a neighbour, for a clock that is a little off), or null. Always compares all
 * three. The caller refuses a step it has already taken.
 */
export function totpStep(secret: string, code: string, now: number): number | null {
  const given = Buffer.alloc(6);
  given.write(code.slice(0, 6), 'latin1');
  const at = Math.floor(now / TOTP_STEP_MS);
  let found: number | null = null;
  for (const step of [at - 1, at, at + 1]) if (step >= 0 && timingSafeEqual(given, Buffer.from(totpCode(secret, step)))) found = step;
  return /^\d{6}$/.test(code) ? found : null;
}

export function otpauthUrl(secret: string, issuer: string, account: string): string {
  const label = `${encodeURIComponent(issuer.replace(/:/g, ' '))}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer.replace(/:/g, ' '))}&algorithm=SHA1&digits=6&period=30`;
}
