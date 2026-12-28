/**
 * Where a self-hosted AppuBot keeps things, and what its service tells it (environment, `deploy/selfhost`). The data
 * (bots' chats, settings, sign-ins) and the config (the key that seals the secrets, the web page's login) sit in two
 * folders, so a copy of the data alone doesn't carry the key that opens it.
 */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { CorePaths } from '../main/core/context';
import { doorPeers, type Peers } from './door/peers';

export interface ServerConfig {
  paths: CorePaths;
  configDir: string;
  /** the gateway's port on loopback; absent: the one in Settings */
  gatewayPort?: number;
  /** the web door's port on loopback, which the reverse proxy forwards to */
  doorPort: number;
  /** the second address the door listens on, and the proxies it answers there */
  doorPeers: Peers;
  /** the web page's address as the person opens it (an origin: no path) */
  publicUrl: string;
  /** the built web page (`apps/desktop/out/selfhost`) */
  webDir: string;
}

function port(name: string, raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65_535) throw new Error(`${name} must be a port number (1 to 65535), not "${raw}"`);
  return n;
}

/** The web page's address: https, or http on this computer alone (an SSH tunnel). A password never crosses a network in the clear. */
export function publicOrigin(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error(`APPUBOT_PUBLIC_URL is not an address: "${raw}"`); }
  const local = u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !local) throw new Error('APPUBOT_PUBLIC_URL must start with https:// (http:// works for localhost only)');
  if (u.pathname !== '/' || u.search || u.hash || u.username || u.password) throw new Error('APPUBOT_PUBLIC_URL must be an address alone, like https://bots.example.com');
  return u.origin;
}

/** `outDir`: the folder of the built server (`apps/desktop/out/server`), which its workers and the bots' bridge are found from. */
export function serverConfig(env: NodeJS.ProcessEnv, outDir: string, home = homedir()): ServerConfig {
  const dataDir = resolve(env.APPUBOT_DATA_DIR || join(home, '.local', 'share', 'botolo'));
  const configDir = resolve(env.APPUBOT_CONFIG_DIR || join(home, '.config', 'botolo'));
  const gatewayPort = port('APPUBOT_PORT', env.APPUBOT_PORT);
  const doorPort = port('APPUBOT_DOOR_PORT', env.APPUBOT_DOOR_PORT) ?? 7891;
  return {
    configDir,
    doorPort,
    doorPeers: doorPeers(env.APPUBOT_DOOR_HOST?.trim(), env.APPUBOT_DOOR_PROXIES),
    publicUrl: publicOrigin(env.APPUBOT_PUBLIC_URL?.trim() || `http://localhost:${doorPort}`),
    webDir: resolve(env.APPUBOT_WEB_DIR || join(outDir, '..', 'selfhost')),
    ...(gatewayPort ? { gatewayPort } : {}),
    paths: {
      dataDir,
      botsRoot: resolve(env.APPUBOT_BOTS_ROOT || join(home, 'Botolo')),
      filesDir: join(dataDir, 'files'),
      logsDir: join(dataDir, 'logs'),
      bridgePath: resolve(env.APPUBOT_BRIDGE_PATH || join(outDir, 'bridge.mjs')),
      memoryWorkerPath: join(outDir, 'memoryWorker.js'),
      memoryWasmPath: join(outDir, 'ort-wasm-simd-threaded.wasm'),
    },
  };
}
