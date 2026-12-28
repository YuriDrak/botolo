/**
 * The web door of the person's own server (src/server): who is signed in to this page. The door keeps the session and
 * the gateway's token; the page only asks whether it is still let in when its socket is refused, and goes to the door's
 * own sign-in page when it isn't.
 */
import type { GatewayLike } from '../lib/gateway';

export interface DoorState { setup: boolean; signedIn: boolean; name?: string }

/** the door is asked at most once in this long, however often the socket fails */
export const ASK_EVERY_MS = 3000;

/** What the door says, or null when it (or the server behind it) can't be asked now. */
export async function doorState(fetcher: typeof fetch = fetch): Promise<DoorState | null> {
  try {
    const res = await fetcher('/door/state', { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    const v = (await res.json()) as Partial<DoorState> | null;
    return v && typeof v.signedIn === 'boolean' ? { setup: v.setup === true, signedIn: v.signedIn, ...(typeof v.name === 'string' ? { name: v.name } : {}) } : null;
  } catch { return null; }
}

let leaving = false;
/** To the door's sign-in page, once. */
export function toLogin(): void {
  if (leaving) return;
  leaving = true;
  window.location.assign('/login');
}

/**
 * Follows the socket: each time it is refused or drops, the door is asked whether this browser is still signed in. Only
 * its clear "no" leaves the page; a server that is down or restarting is left to the client's own retries.
 */
export function watchDoor(client: Pick<GatewayLike, 'onState'>, o: { ask?: () => Promise<DoorState | null>; leave?: () => void; now?: () => number } = {}): () => void {
  const ask = o.ask ?? (() => doorState());
  const leave = o.leave ?? toLogin;
  const now = o.now ?? Date.now;
  let last = -Infinity;
  let asking = false;
  return client.onState((state) => {
    if (state !== 'reconnecting' && state !== 'unauthorized') return;
    if (asking || now() - last < ASK_EVERY_MS) return;
    asking = true;
    last = now();
    void ask().then((d) => { if (d && !d.signedIn) leave(); }).finally(() => { asking = false; });
  });
}

/** Signs this browser out of the page (`everywhere`: every browser), then shows the sign-in; throws when the server can't be told. */
export async function leaveDoor(everywhere = false): Promise<void> {
  const res = await fetch(everywhere ? '/door/logout-all' : '/door/logout', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' });
  // 401: signed out already
  if (!res.ok && res.status !== 401) throw new Error(`HTTP ${res.status}`);
  toLogin();
}
