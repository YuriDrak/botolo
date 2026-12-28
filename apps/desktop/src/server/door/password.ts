/** The login's password: scrypt at 128 MB a try, two tries at once at most so guesses from outside can't fill the memory. */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export interface PasswordHash { N: number; r: number; p: number; salt: string; hash: string }

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 256;
const COST = { N: 2 ** 17, r: 8, p: 1 };
const AT_ONCE = 2;

let running = 0;
const waiting: (() => void)[] = [];
async function turn<T>(fn: () => Promise<T>): Promise<T> {
  // a finished try hands its place to the next one waiting, so `running` only moves when nobody waits
  if (running >= AT_ONCE) await new Promise<void>((r) => waiting.push(r));
  else running++;
  try { return await fn(); } finally {
    const next = waiting.shift();
    if (next) next(); else running--;
  }
}

const derive = (password: string, salt: Buffer, c: { N: number; r: number; p: number }): Promise<Buffer> =>
  turn(() => new Promise((resolve, reject) => {
    // the same password typed on another keyboard may come composed differently
    scrypt(password.normalize('NFKC'), salt, 32, { N: c.N, r: c.r, p: c.p, maxmem: 256 * c.N * c.r }, (e, key) => (e ? reject(e) : resolve(key)));
  }));

/** Why a new password won't do, or null. */
export function passwordProblem(password: string): string | null {
  const n = [...password].length;
  if (n < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters.`;
  return null;
}

export async function hashPassword(password: string): Promise<PasswordHash> {
  const salt = randomBytes(16);
  return { ...COST, salt: salt.toString('base64'), hash: (await derive(password, salt, COST)).toString('base64') };
}

/** With no `stored` (nothing set up) it costs the same and is never right. */
export async function checkPassword(password: string, stored: PasswordHash | undefined): Promise<boolean> {
  const salt = stored ? Buffer.from(stored.salt, 'base64') : Buffer.alloc(16);
  const got = await derive(password.slice(0, PASSWORD_MAX), salt, stored ?? COST);
  const want = stored ? Buffer.from(stored.hash, 'base64') : Buffer.alloc(32);
  const same = want.length === got.length && timingSafeEqual(got, want);
  return same && !!stored && password.length <= PASSWORD_MAX;
}
