/**
 * Dev-only: the desktop app's bridge to the person's own server (`native().ownServer`), for setup's step and Settings ›
 * Account in the mock. `?ownserver=ok` finds one; `address`, `unreachable`, `certificate` or `other` answers that; without
 * it there is no bridge, as in a browser. `&serverlast=<address>`: the one used last. Nothing starts again here: "Opening"
 * stays. With setup: `?onboarding=1&step=computer&ownserver=ok`, or `&step=server`.
 */
import type { OwnServerBridge, OwnServerCheck } from '../../../preload/api';

const WHYS = ['address', 'unreachable', 'certificate', 'other'] as const;

export function mockOwnServer(search: string): OwnServerBridge | undefined {
  const q = new URLSearchParams(search);
  const asked = q.get('ownserver');
  if (!asked) return undefined;
  const why = WHYS.find((w) => w === asked);
  const answer = async (address: string): Promise<OwnServerCheck> => {
    await new Promise((done) => setTimeout(done, 900));
    const host = address.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    return why ? { ok: false, why } : { ok: true, origin: `https://${host}`, name: host };
  };
  return { last: async () => q.get('serverlast'), check: answer, use: answer };
}
