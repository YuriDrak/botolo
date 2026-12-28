/**
 * Seals the Vault's secrets and the sign-ins the core keeps (`CoreDeps.secretBox`) where there is no OS keychain: with
 * AES-256-GCM and a key of this server's own in its config folder, readable by its user alone. It keeps a copy of the
 * data folder closed; it is no guard against a program that runs as the same user, the bots' own included.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const FORMAT = 1;

export interface SecretBox { encrypt(plain: string): string; decrypt(sealed: string): string }

/** The server's key, made the first time. One that can't be read is an error, never replaced: what it sealed would be lost. */
export function loadKey(configDir: string): Buffer {
  mkdirSync(configDir, { recursive: true, mode: 0o700 });
  const file = join(configDir, 'secret.key');
  try {
    writeFileSync(file, randomBytes(KEY_BYTES).toString('base64') + '\n', { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64');
  if (key.length !== KEY_BYTES) throw new Error(`${file} is not a valid key. Put the original back: without it the saved secrets can't be opened.`);
  chmodSync(file, 0o600);
  return key;
}

export function createSecretBox(key: Buffer): SecretBox {
  return {
    encrypt(plain) {
      const iv = randomBytes(IV_BYTES);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return Buffer.concat([Buffer.from([FORMAT]), iv, c.getAuthTag(), body]).toString('base64');
    },
    decrypt(sealed) {
      const raw = Buffer.from(sealed, 'base64');
      if (raw.length < 1 + IV_BYTES + TAG_BYTES || raw[0] !== FORMAT) throw new Error('not a secret this server sealed');
      const d = createDecipheriv('aes-256-gcm', key, raw.subarray(1, 1 + IV_BYTES), { authTagLength: TAG_BYTES });
      d.setAuthTag(raw.subarray(1 + IV_BYTES, 1 + IV_BYTES + TAG_BYTES));
      return Buffer.concat([d.update(raw.subarray(1 + IV_BYTES + TAG_BYTES)), d.final()]).toString('utf8');
    },
  };
}
