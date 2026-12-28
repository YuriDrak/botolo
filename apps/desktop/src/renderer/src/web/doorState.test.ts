import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionState } from '@appubot/client';
import { ASK_EVERY_MS, doorState, watchDoor, type DoorState } from './doorState';

const answers = (status: number, body: unknown): typeof fetch => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe('what the web door says', () => {
  it('is read from /door/state', async () => {
    const fetcher = vi.fn(answers(200, { setup: true, signedIn: true, name: 'yuri' }));
    expect(await doorState(fetcher)).toEqual({ setup: true, signedIn: true, name: 'yuri' });
    expect(fetcher.mock.calls[0]![0]).toBe('/door/state');
  });
  it('is nothing when the server is down or answers something else', async () => {
    expect(await doorState(answers(502, { error: 'down' }))).toBeNull();
    expect(await doorState(answers(200, {}))).toBeNull();
    expect(await doorState((async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch)).toBeNull();
  });
});

describe('a socket turned away', () => {
  let tell: (s: ConnectionState) => void = () => undefined;
  const client = { onState: (fn: (s: ConnectionState) => void) => { tell = fn; return () => undefined; } };
  const watch = (d: DoorState | null) => {
    let at = 0;
    const ask = vi.fn(async () => d);
    const leave = vi.fn();
    watchDoor(client as never, { ask, leave, now: () => at });
    return { ask, leave, later: (ms: number) => { at += ms; } };
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('leaves for the login page when this browser is signed out', async () => {
    const { leave } = watch({ setup: true, signedIn: false });
    tell('unauthorized');
    await settle();
    expect(leave).toHaveBeenCalledTimes(1);
  });
  it('stays while signed in, or while the server can’t be asked, however often it drops', async () => {
    for (const d of [{ setup: true, signedIn: true }, null]) {
      const { ask, leave, later } = watch(d);
      for (let i = 0; i < 5; i++) { tell('reconnecting'); await settle(); }
      expect(ask).toHaveBeenCalledTimes(1);
      later(ASK_EVERY_MS);
      tell('reconnecting');
      await settle();
      expect(ask).toHaveBeenCalledTimes(2);
      expect(leave).not.toHaveBeenCalled();
    }
  });
  it('asks nothing while it connects or is connected', () => {
    const { ask } = watch(null);
    tell('connecting');
    tell('connected');
    expect(ask).not.toHaveBeenCalled();
  });
});

describe('signing out of the page', () => {
  beforeEach(() => { vi.resetModules(); vi.stubGlobal('window', { location: { assign: vi.fn() } }); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const run = async (everywhere: boolean, status: number) => {
    const fetcher = vi.fn(answers(status, {}));
    vi.stubGlobal('fetch', fetcher);
    const { leaveDoor } = await import('./doorState');
    const failed = await leaveDoor(everywhere).then(() => false, () => true);
    return { failed, call: fetcher.mock.calls[0]!, assign: window.location.assign as ReturnType<typeof vi.fn> };
  };
  it('posts JSON to the door, then shows the login', async () => {
    const { call, assign } = await run(false, 200);
    expect(call[0]).toBe('/door/logout');
    expect(call[1]).toMatchObject({ method: 'POST', headers: { 'content-type': 'application/json' } });
    expect(assign).toHaveBeenCalledWith('/login');
    expect((await run(true, 200)).call[0]).toBe('/door/logout-all');
  });
  it('stays on the page when the server didn’t do it', async () => {
    const { failed, assign } = await run(false, 502);
    expect(failed).toBe(true);
    expect(assign).not.toHaveBeenCalled();
  });
});
