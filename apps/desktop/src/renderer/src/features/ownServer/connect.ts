/**
 * Going over to the person's own server from the desktop app (setup's step, Settings › Account): the address is
 * checked, then kept, and the app starts again on that server's page. The bridge (`native().ownServer`, main's) does
 * the work; it is absent in a browser, where nothing of this shows. Pure but for the bridge: tested with vitest.
 */
import type { OwnServerBridge, OwnServerCheck } from '../../../../preload/api';

export type ServerWhy = Extract<OwnServerCheck, { ok: false }>['why'];

/** Where the form stands: `opening` lasts until the app goes away. */
export type ServerForm =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'failed'; why: ServerWhy }
  | { kind: 'opening'; name: string };

/**
 * Checks `address` and goes over to it, telling `show` each step. `live`: the form is still on screen (someone who
 * went back meanwhile stays on this computer). True once the app is about to start again.
 */
export async function connectOwnServer(bridge: Pick<OwnServerBridge, 'check' | 'use'>, address: string, show: (s: ServerForm) => void, live: () => boolean = () => true): Promise<boolean> {
  const at = address.trim();
  if (!at) { show({ kind: 'failed', why: 'address' }); return false; }
  show({ kind: 'checking' });
  try {
    const found = await bridge.check(at);
    if (!live()) return false;
    if (!found.ok) { show({ kind: 'failed', why: found.why }); return false; }
    show({ kind: 'opening', name: found.name || new URL(found.origin).host });
    // main checks again as it takes it: the server may have gone in between
    const used = await bridge.use(at);
    if (used.ok) return true;
    if (live()) show({ kind: 'failed', why: used.why });
  } catch {
    if (live()) show({ kind: 'failed', why: 'unreachable' });
  }
  return false;
}
