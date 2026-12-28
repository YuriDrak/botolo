import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CloudAccountView } from '@appubot/protocol';

const made: { baseUrl: string; token: string; device: { id: string } }[] = [];
vi.mock('@appubot/client', async (real) => ({
  ...(await real<typeof import('@appubot/client')>()),
  GatewayClient: class {
    constructor(o: (typeof made)[number]) { made.push(o); }
    onState() { return () => undefined; }
    onAny() { return () => undefined; }
    connect() { /* nothing to reach */ }
  },
}));

/** the page as `vite.selfhost.config.ts` builds it, on a server of its own */
beforeEach(() => {
  vi.resetModules();
  made.length = 0;
  vi.stubEnv('VITE_APPUBOT_WEB', '1');
  vi.stubEnv('VITE_APPUBOT_SELFHOST', '1');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('the page of the person’s own server', () => {
  it('talks to its own address as the owner’s window, with nothing secret in the page', async () => {
    const { createSelfhostNative, DOOR_TOKEN } = await import('./selfhostNative');
    vi.stubGlobal('window', { location: { origin: 'https://bots.example.com' }, addEventListener: () => undefined, matchMedia: () => ({ matches: false, addEventListener: () => undefined }) });
    const bridge = createSelfhostNative('1.0.0');
    expect(await bridge.getGateway()).toEqual({ url: 'https://bots.example.com', token: DOOR_TOKEN, deviceId: 'desktop' });
    (window as unknown as { appubot: unknown }).appubot = bridge;
    const { initGateway } = await import('../lib/gateway');
    await initGateway();
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ baseUrl: 'https://bots.example.com', token: 'door', device: { id: 'desktop' } });
  });

  it('keeps the account and leaves the cloud’s computers, plans and teams out', async () => {
    const { accountOnly } = await import('../features/cloud/cloudAccount');
    const view = {
      signedIn: true, paired: true, signingIn: true, teams: [{ team: { id: 't' } }], computer: { state: 'running' },
      account: { id: 'a', email: 'a@b.co', createdAt: 1, signupsOpen: true, plan: 'pro', subscription: { plan: 'pro' } },
    } as unknown as CloudAccountView;
    expect(accountOnly(view)).toEqual({ signedIn: true, paired: false, signingIn: true, account: { id: 'a', email: 'a@b.co', createdAt: 1, signupsOpen: true } });
  });

  it('has the settings of a computer, without Billing', async () => {
    const { useSettingsShown } = await import('../features/settings/shown');
    let shown: ReturnType<typeof useSettingsShown> = () => false;
    const Ask = () => { shown = useSettingsShown(); return null; };
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    renderToStaticMarkup(createElement(Ask));
    for (const id of ['general', 'account', 'providers', 'apps', 'vault', 'channels', 'devices', 'api', 'storage', 'backups'] as const) expect(shown(id), id).toBe(true);
    for (const id of ['billing', 'heyAppu', 'transfer', 'team', 'voice'] as const) expect(shown(id), id).toBe(false);
  });

  it('sells nothing in the account menu, and offers support by email alone', async () => {
    const { accountMenuItems } = await import('../components/layout/accountMenu');
    const on = new Proxy({}, { get: () => () => undefined }) as never;
    const items = accountMenuItems({ supported: true, signedIn: true, plan: { name: 'Free', upgrade: 'personal', inviteTeam: null }, ownServer: true, on } as never);
    const labels = items.flatMap((i) => (i && typeof i === 'object' && 'label' in i ? [i.label] : []));
    expect(labels).not.toContain('Upgrade plan');
    expect(labels).not.toContain('Billing');
    expect(labels).toContain('Account');
    expect(JSON.stringify(items)).not.toContain('"items"');
  });

  it('gives a file from the server at its own address, with nothing brought over', async () => {
    const { remoteComputer, OWN_SERVER } = await import('../features/cloud/remoteFiles');
    expect(remoteComputer()).toBe(OWN_SERVER);
  });
});
