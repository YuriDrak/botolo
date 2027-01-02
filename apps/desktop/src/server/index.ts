/**
 * AppuBot on a computer without a screen: the desktop app's core (gateway, bots, agents, routines, channels) as a plain
 * Node process, for a service (`deploy/selfhost`). It is the person's own computer, as the desktop app is, so
 * `CoreDeps.cloud` stays absent and phones pair with it by code as with any other. What needs a window (the tray, voice,
 * computer use, teach mode) isn't given to the core, which then says it isn't there.
 *
 * The gateway listens on loopback alone. Browsers come through the web door (`door/`), on loopback too, behind the
 * person's reverse proxy. Phones come through AppuBot Connect, which the computer dials itself.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { createHash } from 'node:crypto';
import { hostname } from 'node:os';
import { createAgentRuntime } from '@appubot/agent-runtime';
import { createCore } from '../main/core/app';
import { errMsg } from '../main/core/util';
import { fileLogger } from '../main/electron/logger';
import { startDoor } from './door';
import { isSetUp } from './door/loginStore';
import { serverConfig } from './paths';
import { createRenderer } from './render';
import { createSecretBox, loadKey } from './secretBox';

declare const __APPUBOT_VERSION__: string;

/** One server per data folder: a second would write over the first one's files. Linux frees the name when the process ends. */
function lockDataDir(dataDir: string): Promise<Server> {
  const name = `\0botolo-server-${createHash('sha256').update(dataDir).digest('hex').slice(0, 32)}`;
  return new Promise((resolve, reject) => {
    const s = createServer((c) => c.destroy());
    s.once('error', (e: NodeJS.ErrnoException) => reject(e.code === 'EADDRINUSE' ? new Error(`AppuBot is already running on ${dataDir}`) : e));
    s.listen(name, () => { s.unref(); resolve(s); });
  });
}

const noScreen = (what: string) => (): never => { throw new Error(`This server has no screen to ${what} on.`); };

async function main(): Promise<void> {
  // everything this server writes is its user's alone
  process.umask(0o077);
  process.env.APPUBOT_VERSION = __APPUBOT_VERSION__;
  const { paths, configDir, gatewayPort, doorPort, doorPeers, publicUrl, webDir } = serverConfig(process.env, __dirname);
  mkdirSync(paths.logsDir, { recursive: true });
  const log = fileLogger(paths.logsDir, !!process.env.APPUBOT_DEBUG);
  await lockDataDir(paths.dataDir);
  if (!existsSync(paths.bridgePath)) throw new Error(`The bots' tools aren't built (${paths.bridgePath}). Run: pnpm build:server`);

  const render = createRenderer({ dataDir: paths.dataDir, log: (m) => log.info(m) });
  let stop: (why: string, code?: number) => void = () => undefined;
  const core = createCore({
    paths,
    runtime: (hooks) => createAgentRuntime({ hooks, dataDir: paths.dataDir }),
    ...render,
    secretBox: createSecretBox(loadKey(configDir)),
    // (a rejection: those who only try it catch one, and a throw would go past them)
    openExternal: async () => noScreen('open a page')(),
    openTerminal: noScreen('open a terminal'),
    nativeNotify: async (title, body) => {
      if (door?.push.count()) void door.push.sendAll({ title, body, url: '/' });
      return { shown: false, error: 'headless' };
    },
    // the service starts it again (`Restart=always`)
    relaunch: () => stop('restart asked for'),
    computerBackends: () => [],
    helperTransport: () => null,
    isAppFocused: () => false,
    windowHidden: () => true,
    webAddress: publicUrl,
    accountRequired: true,
    threadOpeners: true,
    version: __APPUBOT_VERSION__,
    hostName: hostname(),
    systemLanguage: () => Intl.DateTimeFormat().resolvedOptions().locale,
    log,
    host: '127.0.0.1',
    ...(gatewayPort ? { port: gatewayPort } : {}),
  });

  let door: Awaited<ReturnType<typeof startDoor>> | undefined;
  let stopping = false;
  stop = (why, code = 0) => {
    if (stopping) return;
    stopping = true;
    log.info(`server: stopping (${why})`);
    void Promise.race([(async () => { await door?.close(); await core.stop(); })(), new Promise((r) => setTimeout(r, 15_000))])
      .catch((e: unknown) => { log.error('server: stopping failed', errMsg(e)); })
      .finally(() => process.exit(code));
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));

  try {
    await core.start();
    door = await startDoor({ port: doorPort, peers: doorPeers, publicUrl, webDir, configDir, gateway: { port: () => core.gateway.port, ownerToken: core.ownerToken }, log, ...(process.env.APPUBOT_NAME ? { name: process.env.APPUBOT_NAME } : {}) });
  } catch (e) {
    log.error('server: could not start', errMsg(e));
    stop('failed to start', 1);
    return;
  }
  log.info(`server: AppuBot ${__APPUBOT_VERSION__} is up: ${publicUrl} (web door on 127.0.0.1:${door.port}, gateway on 127.0.0.1:${core.gateway.port})`);
  if (!isSetUp(configDir)) log.info('server: the web page has no login yet. Make a setup link with: botolo setup');
}

main().catch((e: unknown) => { console.error(errMsg(e)); process.exit(1); });
