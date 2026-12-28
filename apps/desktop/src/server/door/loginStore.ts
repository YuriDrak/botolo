/**
 * The web door's login on disk: `door-login.json` in the config folder (0600). Password (scrypt), authenticator secret,
 * the one-time setup token, sessions and the browsers that signed in before; every token in it is a hash.
 *
 * Two processes write it: the server, and the command line (`createSetupToken`, `resetLogin`), so every change is made
 * under a lock on what the file holds then, never on what the server remembers: a session's "last seen" can't bring
 * back a login that was just reset. The server looks at the file again whenever it changed (`refresh`, a `stat`). A
 * file that is missing or can't be read means nobody is signed in and nobody can set it up: only the command line can.
 */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { randomToken, sha256 } from '../../main/core/util';
import type { PasswordHash } from './password';

export const SETUP_TOKEN_TTL_MS = 30 * 60_000;
/** a session unused for this long, or this old, is over */
export const SESSION_IDLE_MS = 7 * 24 * 60 * 60_000;
export const SESSION_MAX_MS = 30 * 24 * 60 * 60_000;
export const KNOWN_MAX_MS = 365 * 24 * 60 * 60_000;
const MAX_SESSIONS = 50;
const MAX_KNOWN = 20;
/** how often "last seen" goes to disk */
const SEEN_SAVE_MS = 60_000;

export interface StoredSession { hash: string; id: string; createdAt: number; lastSeenAt: number; address: string; device: string }
interface LoginFile {
  version: 1;
  setupToken?: { hash: string; expiresAt: number };
  /** `id`: this login, so a try begun before a reset can't finish after it */
  login?: { id: string; password: PasswordHash; totpSecret: string; lastStep: number };
  sessions: StoredSession[];
  known: { hash: string; at: number }[];
}

const empty = (): LoginFile => ({ version: 1, sessions: [], known: [] });
const pathOf = (configDir: string): string => join(configDir, 'door-login.json');

function read(path: string): LoginFile {
  let raw: string;
  try { raw = readFileSync(path, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return empty();
    throw e;
  }
  const f = JSON.parse(raw) as LoginFile | null;
  if (f?.version !== 1 || !Array.isArray(f.sessions) || !Array.isArray(f.known)) throw new Error(`${path} is damaged. Reset the login to start again.`);
  return f;
}

/** whole or not at all, and nobody else's to read (its own few lines: the command line shouldn't load the core's store) */
function write(path: string, f: LoginFile): void {
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    const fd = openSync(tmp, 'wx', 0o600);
    try { writeFileSync(fd, JSON.stringify(f)); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

const LOCK_STALE_MS = 10_000;
/** `fn` with the file to itself, across processes. What it does is quick and synchronous; a lock left by a crash is taken over. */
function locked<T>(path: string, fn: () => T): T {
  const lock = `${path}.lock`;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  for (let tries = 0; ; tries++) {
    try { closeSync(openSync(lock, 'wx', 0o600)); break; } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      try { if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) { rmSync(lock, { force: true }); continue; } } catch { continue; }
      if (tries > 400) throw new Error(`${lock} is held by another process`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
  try { return fn(); } finally { rmSync(lock, { force: true }); }
}

export interface SetupToken { token: string; expiresAt: number }
function issue(f: LoginFile, now: number): SetupToken {
  const token = randomToken(32);
  f.setupToken = { hash: sha256(token), expiresAt: now + SETUP_TOKEN_TTL_MS };
  return { token, expiresAt: f.setupToken.expiresAt };
}

/* ------------------------------------------------- for the command line */

/** Whether there is a login to sign in with. Not with a damaged file: `createSetupToken` then says what is wrong. */
export function isSetUp(configDir: string): boolean {
  try { return !!read(pathOf(configDir)).login; } catch { return false; }
}

/** A new one-time setup token (the one before stops working), said here once. Throws when the login is set up already. */
export function createSetupToken(configDir: string, now = Date.now()): SetupToken {
  const path = pathOf(configDir);
  return locked(path, () => {
    const f = read(path);
    if (f.login) throw new Error('The login is already set up. Reset it to set it up again.');
    const t = issue(f, now);
    write(path, f);
    return t;
  });
}

/** Forgets the password, the authenticator and every session, and gives a setup token for a new login. Works on a damaged file. */
export function resetLogin(configDir: string, now = Date.now()): SetupToken {
  const path = pathOf(configDir);
  return locked(path, () => {
    const f = empty();
    const t = issue(f, now);
    write(path, f);
    return t;
  });
}

/* -------------------------------------------------------- for the server */

export interface Visitor { address: string; device: string }
export interface SignedIn { session: string; known: string }

export class LoginStore {
  private readonly path: string;
  private file = empty();
  private stamp = '';
  /** sessions used since their "last seen" was saved */
  private seen = new Map<string, number>();
  private savedAt = 0;

  constructor(configDir: string, private now: () => number = Date.now, private onDamaged: (e: unknown) => void = () => undefined) {
    this.path = pathOf(configDir);
    this.refresh();
  }

  /** Takes in what another process changed. Cheap when nothing did. */
  refresh(): void {
    let stamp = 'none';
    try { const s = statSync(this.path, { bigint: true }); stamp = `${s.ino}:${s.mtimeNs}:${s.size}`; } catch { /* none */ }
    if (stamp === this.stamp) return;
    this.stamp = stamp;
    try { this.file = read(this.path); } catch (e) { this.file = empty(); this.onDamaged(e); }
  }

  private change<T>(fn: (f: LoginFile) => T): T {
    return locked(this.path, () => {
      const f = read(this.path);
      const out = fn(f);
      write(this.path, f);
      this.stamp = '';
      this.refresh();
      return out;
    });
  }

  get setUp(): boolean { this.refresh(); return !!this.file.login; }
  /** what a sign-in is checked against */
  get login(): LoginFile['login'] { this.refresh(); return this.file.login; }

  private tokenOk(f: LoginFile, token: string): boolean {
    return !f.login && !!f.setupToken && f.setupToken.hash === sha256(token) && this.now() < f.setupToken.expiresAt;
  }
  setupTokenOk(token: string): boolean { this.refresh(); return this.tokenOk(this.file, token); }

  /** Uses the setup token up and signs its browser in; null when the token stopped counting meanwhile. */
  finishSetup(token: string, login: { password: PasswordHash; totpSecret: string; step: number }, who: Visitor): SignedIn | null {
    return this.change((f) => {
      if (!this.tokenOk(f, token)) return null;
      delete f.setupToken;
      f.login = { id: randomToken(9), password: login.password, totpSecret: login.totpSecret, lastStep: login.step };
      f.sessions = [];
      f.known = [];
      return this.open(f, who);
    });
  }

  /** Signs in with a code's step, once per step; null when that step was used, or the login changed since it was checked. */
  signIn(loginId: string, step: number, who: Visitor, replaces?: string, known?: string): SignedIn | null {
    return this.change((f) => {
      if (f.login?.id !== loginId || step <= f.login.lastStep) return null;
      f.login.lastStep = step;
      if (replaces) f.sessions = f.sessions.filter((s) => s.hash !== replaces);
      return this.open(f, who, known);
    });
  }

  private open(f: LoginFile, who: Visitor, wasKnown?: string): SignedIn {
    const now = this.now();
    const session = randomToken(32), known = randomToken(32);
    f.sessions = f.sessions.filter((s) => this.alive(s)).slice(-(MAX_SESSIONS - 1));
    f.sessions.push({ hash: sha256(session), id: randomToken(6), createdAt: now, lastSeenAt: now, address: who.address, device: who.device });
    f.known = [...f.known.filter((k) => k.hash !== wasKnown && now - k.at < KNOWN_MAX_MS).slice(-(MAX_KNOWN - 1)), { hash: sha256(known), at: now }];
    return { session, known };
  }

  private seenAt(s: StoredSession): number { return Math.max(s.lastSeenAt, this.seen.get(s.hash) ?? 0); }
  private alive(s: StoredSession): boolean {
    const now = this.now();
    return now - s.createdAt < SESSION_MAX_MS && now - this.seenAt(s) < SESSION_IDLE_MS;
  }

  /** The live session with this hash (the cookie's sha256). */
  session(hash: string): StoredSession | undefined {
    this.refresh();
    return this.file.sessions.find((s) => s.hash === hash && this.alive(s));
  }
  sessions(): StoredSession[] {
    this.refresh();
    return this.file.sessions.filter((s) => this.alive(s)).map((s) => ({ ...s, lastSeenAt: this.seenAt(s) }));
  }
  /** The hash of a browser that signed in before, from its cookie. */
  knownBrowser(token: string | undefined): string | undefined {
    if (!token) return undefined;
    this.refresh();
    const hash = sha256(token);
    return this.file.known.find((k) => k.hash === hash && this.now() - k.at < KNOWN_MAX_MS)?.hash;
  }

  /** Someone used this session just now. */
  touch(hash: string): void { this.seen.set(hash, this.now()); }
  saveSeen(force = false): void {
    if (!this.seen.size || (!force && this.now() - this.savedAt < SEEN_SAVE_MS)) return;
    this.savedAt = this.now();
    this.change((f) => {
      for (const s of f.sessions) s.lastSeenAt = this.seenAt(s);
      f.sessions = f.sessions.filter((s) => this.alive(s));
    });
    this.seen.clear();
  }

  end(hash: string): void { this.change((f) => { f.sessions = f.sessions.filter((s) => s.hash !== hash); }); }
  endAll(): void { this.change((f) => { f.sessions = []; f.known = []; }); }
}
