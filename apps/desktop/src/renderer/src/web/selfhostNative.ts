/**
 * The preload bridge (`window.appubot`) on the page of the person's own server: what a browser does for the web build
 * (webNative.ts) it does here too, but there is a gateway, the server's own, behind the web door at this address. The
 * door puts the real token on every request, so the page never has it: `door` only fills its place.
 */
import type { AppuBotDesktopApi } from '../../../preload/api';
import { createWebNative } from './webNative';

export const DOOR_TOKEN = 'door';

export function createSelfhostNative(version: string): AppuBotDesktopApi {
  return {
    ...createWebNative(version, { ownServer: true }),
    // as the desktop app's own window: the gateway takes its token as the owner's
    getGateway: async () => ({ url: window.location.origin, token: DOOR_TOKEN, deviceId: 'desktop' }),
    // the computer behind the page is the server, by the name its gateway gives (once it has answered)
    computerName: async () => {
      const { useStore } = await import('../lib/store');
      const name = (s: ReturnType<typeof useStore.getState>) => (s.macSystem ?? s.system)?.hostName;
      return name(useStore.getState()) ?? new Promise((done) => {
        const off = useStore.subscribe((s) => { const n = name(s); if (n) { off(); done(n); } });
      });
    },
    // kept for the page's first colours at the next visit (scheme-v1.js), before the server's settings are here
    setTheme: async (theme) => {
      try { localStorage.setItem('appubot:web:settings', JSON.stringify({ theme })); } catch { /* storage off */ }
    },
  };
}
