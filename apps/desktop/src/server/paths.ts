/**
 * Where a self-hosted AppuBot keeps things, and what its service tells it (environment, `deploy/selfhost`). The data
 * (bots' chats, settings, sign-ins) and the config (the key that seals the secrets, the web page's login) sit in two
 * folders, so a copy of the data alone doesn't carry the key that opens it.
 */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { CorePaths } from '../main/core/context';

export interface ServerConfig {
  paths: CorePaths;
  configDir: string;
  /** the gateway's port on loopback; absent: the one in Settings */
  gatewayPort?: number;
}

function port(name: string, raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65_535) throw new Error(`${name} must be a port number (1 to 65535), not "${raw}"`);
  return n;
}

/** `outDir`: the folder of the built server (`apps/desktop/out/server`), which its workers and the bots' bridge are found from. */
export function serverConfig(env: NodeJS.ProcessEnv, outDir: string, home = homedir()): ServerConfig {
  const dataDir = resolve(env.APPUBOT_DATA_DIR || join(home, '.local', 'share', 'appubot-server'));
  const configDir = resolve(env.APPUBOT_CONFIG_DIR || join(home, '.config', 'appubot-server'));
  const gatewayPort = port('APPUBOT_PORT', env.APPUBOT_PORT);
  return {
    configDir,
    ...(gatewayPort ? { gatewayPort } : {}),
    paths: {
      dataDir,
      botsRoot: resolve(env.APPUBOT_BOTS_ROOT || join(home, 'AppuBot')),
      filesDir: join(dataDir, 'files'),
      logsDir: join(dataDir, 'logs'),
      bridgePath: resolve(env.APPUBOT_BRIDGE_PATH || join(outDir, '..', '..', '..', '..', 'packages', 'mcp-bridge', 'dist', 'bridge.mjs')),
      memoryWorkerPath: join(outDir, 'memoryWorker.js'),
      memoryWasmPath: join(outDir, 'ort-wasm-simd-threaded.wasm'),
    },
  };
}
