/**
 * The person's own server in place of this computer's bots: reading its address, looking whether such a server answers
 * there, the choice kept between launches, and what its page may do in the app's window (serverMode.ts). The page is a
 * web page like any other as far as this computer goes, so each answer here is no unless there is a reason for yes.
 * Electron-free, so it reads in tests.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { OwnServerCheck } from '../../preload/api';
import { writeFileAtomic } from '../core/store';

/* ---------------------------------------------------------- the address */

/**
 * `bot.example.com` as `https://bot.example.com`; null when it isn't an address. http only for this computer itself (an
 * SSH tunnel). The rules of the Android app's `originOf`.
 */
export function originOf(typed: string): string | null {
  let s = typed.trim();
  // (a backslash is a slash to a URL, and `%` can hide any other sign in the name)
  if (!s || s.length > 2048 || /[\s\\]/.test(s)) return null;
  if (!s.includes('://')) s = `${/^localhost(:\d+)?([/?#]|$)/i.test(s) ? 'http' : 'https'}://${s}`;
  const m = /^(https?):\/\/([^/?#@%]+)(?:[/?#]|$)/i.exec(s);
  if (!m) return null;
  // the name as typed: a URL turns a lone number into an IP address
  const name = m[2]!.replace(/:\d*$/, '').toLowerCase();
  const here = name === 'localhost';
  if (!here && (!name.includes('.') || /^\.|\.\./.test(name))) return null;
  if (m[1]!.toLowerCase() === 'http' && !here) return null;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  return u.username || u.password || !u.hostname ? null : u.origin;
}

/** Whether an address is on the server: a web address of exactly its origin (a `blob:` one says the same origin, and isn't). */
export function onServer(url: string, origin: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && u.origin === origin;
}

/** The server as people say it: `bot.example.com`. */
export const hostOf = (origin: string): string => new URL(origin).host;

/** Its own cookies and storage, apart from every other server's and from the app's own window. */
export const partitionOf = (origin: string): string => `persist:own-server-${createHash('sha256').update(origin).digest('hex').slice(0, 16)}`;

/* ------------------------------------------------------------ the check */

const CHECK_MS = 10_000;
const BODY_MAX = 8 * 1024;
const NAME_MAX = 60;

type Why = Extract<OwnServerCheck, { ok: false }>['why'];

/** The name a server gives itself, fit to show: one line, no invisible or direction-turning characters, not too long. */
export function cleanName(raw: unknown, origin: string): string {
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').replace(/[\p{C}\u2028\u2029]/gu, '').trim() : '';
  return [...name].slice(0, NAME_MAX).join('').trim() || hostOf(origin);
}

const CERTIFICATE = /ERR_(?:CERT|SSL|TLS)|\bCERT_|_CERT\b|SELF_SIGNED|UNABLE_TO_(?:VERIFY|GET_ISSUER)/;

/** Why nothing came back, from Chromium's or Node's words for it. */
export function whyFailed(e: unknown): 'unreachable' | 'certificate' | 'other' {
  const { message, code, cause } = (e ?? {}) as { message?: unknown; code?: unknown; cause?: { message?: unknown; code?: unknown } };
  const said = [message, code, cause?.message, cause?.code].filter((x) => typeof x === 'string').join(' ');
  if (CERTIFICATE.test(said)) return 'certificate';
  return /redirect/i.test(said) ? 'other' : 'unreachable';
}

/** The answer's text; null when it is more than the door ever says. */
async function bodyOf(res: Response, stop: AbortSignal): Promise<string | null> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const cancel = (): void => { void reader.cancel().catch(() => undefined); };
  stop.addEventListener('abort', cancel, { once: true });
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (stop.aborted) throw new Error('timed out');
      if (done) break;
      size += value.byteLength;
      if (size > BODY_MAX) { cancel(); return null; }
      parts.push(value);
    }
  } finally { stop.removeEventListener('abort', cancel); }
  return Buffer.concat(parts).toString('utf8');
}

/**
 * Whether the person's server answers at an address: `GET /door/state`, without cookies, following no redirect. `get`
 * is Chromium's fetch, which trusts the certificates and goes through the proxy the window will.
 */
export async function checkServer(address: string, get: typeof fetch, ms = CHECK_MS): Promise<OwnServerCheck> {
  const origin = originOf(address);
  if (!origin) return { ok: false, why: 'address' };
  const no = (why: Why): OwnServerCheck => ({ ok: false, why });
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_r, reject) => { timer = setTimeout(() => { stop.abort(); reject(new Error('timed out')); }, ms); });
  const ask = async (): Promise<OwnServerCheck> => {
    const res = await get(`${origin}/door/state`, { redirect: 'error', credentials: 'omit', cache: 'no-store', headers: { accept: 'application/json' }, signal: stop.signal });
    // the proxy in front of it answers, the server doesn't
    if (res.status >= 502 && res.status <= 504) return no('unreachable');
    if (res.status !== 200 || !/^application\/json\b/i.test(res.headers.get('content-type') ?? '')) return no('other');
    const text = await bodyOf(res, stop.signal);
    if (text === null) return no('other');
    let v: { setup?: unknown; signedIn?: unknown; name?: unknown } | null;
    try { v = JSON.parse(text) as typeof v; } catch { return no('other'); }
    if (!v || typeof v.setup !== 'boolean' || typeof v.signedIn !== 'boolean') return no('other');
    return { ok: true, origin, name: cleanName(v.name, origin) };
  };
  try { return await Promise.race([ask(), late]); } catch (e) { return no(whyFailed(e)); } finally { clearTimeout(timer); stop.abort(); }
}

/* ----------------------------------------------------------- the choice */

/** `last`: the server used last, kept for the address field when this computer is used instead */
export interface ServerChoice { last: string | null; use: 'server' | 'computer' }

const choiceFile = (userData: string): string => join(userData, 'own-server.json');

/** The kept choice; a file that is missing, broken or names no address means this computer. */
export function readChoice(userData: string): ServerChoice {
  try {
    const v = JSON.parse(readFileSync(choiceFile(userData), 'utf8')) as { last?: unknown; use?: unknown } | null;
    const last = typeof v?.last === 'string' ? originOf(v.last) : null;
    return { last, use: last && v?.use === 'server' ? 'server' : 'computer' };
  } catch { return { last: null, use: 'computer' }; }
}

export function saveChoice(userData: string, choice: ServerChoice): void {
  writeFileAtomic(choiceFile(userData), JSON.stringify(choice), 0o600);
}

/* --------------------------------------------------- what its page may do */

/** Where an address the page wants opened goes: the server's own stays here, a web or mail one to the system's, nothing else. */
export function whereTo(url: string, origin: string): 'here' | 'outside' | 'nowhere' {
  if (onServer(url, origin)) return 'here';
  try { return ['https:', 'http:', 'mailto:'].includes(new URL(url).protocol) ? 'outside' : 'nowhere'; } catch { return 'nowhere'; }
}

const ALLOWED = new Set(['notifications', 'clipboard-sanitized-write', 'fullscreen']);

export interface PermissionAsk {
  permission: string;
  /** the asking frame's address or origin */
  url: string | undefined;
  mainFrame: boolean;
  /** for `media`: what it would hear or see */
  media?: readonly string[];
}

/** Notifications, copying, full screen and the microphone (never the camera), for the server's own page and no frame in it. */
export function mayUse(ask: PermissionAsk, origin: string): boolean {
  if (!ask.mainFrame || !ask.url || !onServer(ask.url, origin)) return false;
  if (ask.permission === 'media') return !!ask.media?.length && ask.media.every((m) => m === 'audio');
  return ALLOWED.has(ask.permission);
}

/** A download the page may start: the server's own file (at the end of any redirects), or one the page made. */
export function mayDownload(chain: readonly string[], origin: string): boolean {
  return chain.length > 0 && chain.every((url) => onServer(/^blob:/i.test(url) ? url.slice(5) : url, origin) || /^data:/i.test(url));
}

/** A name for the save dialog that is only a name, on every system. */
export function downloadName(raw: string): string {
  const name = basename(raw.replace(/\\/g, '/')).replace(/[\p{C}<>:"|?*/]/gu, '_').replace(/^[. ]+|[. ]+$/g, '');
  const at = name.lastIndexOf('.');
  const ext = at > 0 && name.length - at <= 20 ? name.slice(at) : '';
  return (ext ? name.slice(0, at) : name).slice(0, 150) + ext || 'download';
}

/** Yes at most `max` times in `ms`: a page can't fill the screen with browser tabs. */
export function atMost(max: number, ms: number, now: () => number = Date.now): () => boolean {
  let times: number[] = [];
  return () => {
    const t = now();
    times = times.filter((x) => t - x < ms);
    if (times.length >= max) return false;
    times.push(t);
    return true;
  };
}
