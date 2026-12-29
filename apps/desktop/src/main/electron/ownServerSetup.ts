/**
 * Choosing the person's own server: the check through Chromium, starting the app again on the choice, the window's
 * bridge (`window.appubot.ownServer`, the setup) and the small window with the address that the tray and the app menu
 * open. The local pages are ownServerPage.ts's; serverMode.ts shows them over the server's page.
 */
import { BrowserWindow, app, ipcMain, session, type WebContents, type WebPreferences } from 'electron';
import { getLocale } from '@appubot/chat-core';
import type { OwnServerCheck } from '../../preload/api';
import { attachEditMenu } from './editMenu';
import { checkServer, hostOf, readChoice, saveChoice, type ServerChoice } from './ownServer';
import { actionOf, localPageUrl, type LocalPage, type PageAction } from './ownServerPage';
import { ownText } from './ownServerText';
import { HIDDEN_ARG } from './systemAccess';
import { appIconPath, isHeadless, mainWindow, markQuitting, themeBackground } from './window';

/** Looks for the server as the window will load it (the system's proxy and certificates), without any cookie. */
export function checkHere(address: string): Promise<OwnServerCheck> {
  const apart = session.fromPartition('own-server-check');
  return checkServer(address, (url, init) => apart.fetch(String(url), init));
}

let restarting = false;
/**
 * Keeps the choice and starts the app again on it, by the way the window's own relaunch takes (`appubot:relaunch`): a
 * confirmed quit, so what runs here is stopped and saved first. `after`: time for an answer to reach the window.
 */
export function switchTo(choice: ServerChoice, after = 0): void {
  if (restarting) return;
  saveChoice(app.getPath('userData'), choice);
  restarting = true;
  setTimeout(() => {
    markQuitting();
    app.relaunch({
      // the person asked for it: in front, even when this run began hidden at login
      args: process.argv.slice(1).filter((a) => a !== HIDDEN_ARG),
      // an AppImage's own executable is in a mount that goes with this run
      ...(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE } : {}),
    });
    app.quit();
  }, after);
}

/** For a webContents that shows only the local pages: no script, no preload, a session of its own that keeps nothing. */
export const LOCAL_PREFS: WebPreferences = { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, partition: 'own-server-pages' };

export function showLocal(wc: WebContents, page: LocalPage): void {
  if (!wc.isDestroyed()) void wc.loadURL(localPageUrl(page, getLocale())).catch(() => undefined);
}

/** Hears the local pages' buttons; such a webContents goes nowhere else. */
export function onLocalAction(wc: WebContents, fn: (a: PageAction) => void): void {
  attachEditMenu(wc);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e) => {
    e.preventDefault();
    const a = actionOf(e.url);
    if (a) fn(a);
  });
}

let small: BrowserWindow | null = null;

/** "Use my own server…": the address in a small window of its own. */
export function openOwnServerWindow(): void {
  if (isHeadless()) return;
  if (small && !small.isDestroyed()) { small.show(); small.focus(); return; }
  const w = new BrowserWindow({
    width: 480,
    height: 420,
    show: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: ownText('title'),
    autoHideMenuBar: true,
    backgroundColor: themeBackground(),
    ...(process.platform === 'linux' ? { icon: appIconPath() } : {}),
    webPreferences: LOCAL_PREFS,
  });
  small = w;
  w.on('closed', () => { if (small === w) small = null; });
  w.once('ready-to-show', () => { w.show(); w.webContents.focus(); });
  const show = (typed: string, more: { busy?: boolean; why?: Extract<OwnServerCheck, { ok: false }>['why'] } = {}): void =>
    showLocal(w.webContents, { kind: 'address', typed, stops: true, ...more });
  let looking = false;
  onLocalAction(w.webContents, (a) => {
    if (a.do !== 'connect' || looking) return;
    looking = true;
    show(a.address, { busy: true });
    void checkHere(a.address).then((r) => {
      looking = false;
      // closed meanwhile: never mind
      if (w.isDestroyed()) return;
      if (r.ok) switchTo({ last: r.origin, use: 'server' }); else show(a.address, { why: r.why });
    });
  });
  const { last } = readChoice(app.getPath('userData'));
  show(last ? hostOf(last) : '');
}

export function registerOwnServerIpc(): void {
  // the main window's page alone (the setup is there)
  const handle = <T>(channel: string, fn: (address: string) => T): void => {
    ipcMain.handle(channel, (e, address: unknown) => {
      if (e.sender !== mainWindow()?.webContents) throw new Error('Not from this window');
      return fn(typeof address === 'string' ? address : '');
    });
  };
  handle('appubot:ownServerLast', () => readChoice(app.getPath('userData')).last);
  handle('appubot:ownServerCheck', (address) => checkHere(address));
  handle('appubot:ownServerUse', async (address) => {
    const r = await checkHere(address);
    if (r.ok) switchTo({ last: r.origin, use: 'server' }, 400);
    return r;
  });
}
