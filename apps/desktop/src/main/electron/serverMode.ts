/**
 * The app on the person's own server: its window shows that server's page, and none of this computer's own (the core,
 * the bots, computer use, `appubot://` links) starts. The page is trusted no more than a web page in a browser:
 *
 *  - it gets a sandboxed page in a session of its own, and one call into the app (preload/serverWindow.ts);
 *  - the window stays on exactly the server's origin; other links open in the browser, its own files in a window with
 *    the same limits and not even that call;
 *  - permissions, downloads and addresses are decided in ownServer.ts, and a certificate that isn't valid is never let by.
 *
 * The app's own pages here (the address, "opening", why it doesn't open: ownServerPage.ts) are a view over the page, a
 * webContents apart that main alone listens to. While the server doesn't answer it is looked for again now and then,
 * and when the computer wakes. Closing hides to the tray, as the app does on this computer.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BrowserWindow, Menu, Tray, WebContentsView, app, ipcMain, nativeTheme, powerMonitor, screen, session, shell, systemPreferences, type MenuItemConstructorOptions, type Session, type WebContents, type WebPreferences } from 'electron';
import { t } from '@appubot/chat-core';
import type { OwnServerCheck } from '../../preload/api';
import { errMsg } from '../core/util';
import { attachEditMenu } from './editMenu';
import { startLanguage } from './language';
import { fileLogger } from './logger';
import { atMost, downloadName, hostOf, mayDownload, mayUse, onServer, partitionOf, whereTo, whyFailed } from './ownServer';
import type { LocalPage, PageAction } from './ownServerPage';
import { LOCAL_PREFS, checkHere, onLocalAction, showLocal, switchTo } from './ownServerSetup';
import { ownText } from './ownServerText';
import { stillRunningHint } from './quit';
import { openedAtLogin, type LoginItem } from './systemAccess';
import { trayIcon } from './tray';
import { appIconPath, isHeadless, isQuitting, markQuitting, themeBackground } from './window';
import { MIN_WINDOW_SIZE, openingBounds, parseWindowState, type WindowState } from './windowBounds';

export interface ServerModeOptions {
  origin: string;
  dataDir: string;
  logsDir: string;
  /** the real app only (never dev builds or test instances) */
  loginItem?: LoginItem;
}

type Why = Extract<OwnServerCheck, { ok: false }>['why'];

/** ERR_ABORTED: a load replaced by another, stopped, or turned into a download */
const ABORTED = -3;
/** a server that takes the connection and says nothing */
const OPEN_MS = 30_000;
const AGAIN_MS = 20_000;
const FILE_WINDOWS = 10;

export async function runServerMode(o: ServerModeOptions): Promise<void> {
  const { origin } = o;
  let show: () => void = () => undefined;
  app.on('second-instance', () => show());
  app.on('activate', () => show());
  app.on('window-all-closed', () => { /* stay alive in the menu bar */ });
  // nothing here is cut short by quitting: no question, and the window may close for real
  app.on('before-quit', () => markQuitting());

  await app.whenReady();
  try { mkdirSync(o.logsDir, { recursive: true }); } catch { /* nothing is written down */ }
  const log = fileLogger(o.logsDir, !!process.env.APPUBOT_DEBUG);
  log.info(`own server: showing ${origin}`);
  await startLanguage(o.dataDir);
  // no page here sets the language
  ipcMain.removeAllListeners('appubot:language');

  // never let by, whichever page asks; and no certificate of this computer's is handed over unasked
  app.on('certificate-error', (e, _wc, _url, _error, _cert, answer) => { e.preventDefault(); answer(false); });
  app.on('select-client-certificate', (e, _wc, _url, _list, answer) => { e.preventDefault(); answer(); });

  /* -------------------------------------------------------- the page */

  const own = session.fromPartition(partitionOf(origin));
  const pagePrefs: WebPreferences = {
    session: own, contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: false, safeDialogs: true, spellcheck: true,
    // the window's own PDF reader (the Library's file viewer)
    plugins: true,
  };
  const saved = readState();
  const here = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const opening = openingBounds(saved, screen.getAllDisplays().map((d) => d.workArea), here);
  const win = new BrowserWindow({
    ...opening.bounds,
    minWidth: MIN_WINDOW_SIZE.width,
    minHeight: MIN_WINDOW_SIZE.height,
    show: false,
    title: 'AppuBot',
    autoHideMenuBar: true,
    backgroundColor: themeBackground(),
    ...(process.platform === 'linux' ? { icon: appIconPath() } : {}),
    webPreferences: { ...pagePrefs, preload: join(__dirname, '../preload/serverWindow.js') },
  });
  const page = win.webContents;

  const mayOpen = atMost(8, 10_000);
  const outside = (url: string): void => {
    if (whereTo(url, origin) === 'outside' && mayOpen()) void shell.openExternal(url).catch((e: unknown) => log.warn('own server: a link did not open', errMsg(e)));
  };
  /** What the server's page and its file windows are held to alike. */
  const hold = (wc: WebContents): void => {
    attachEditMenu(wc);
    wc.setWindowOpenHandler(({ url }) => {
      if (whereTo(url, origin) === 'here') openFile(url); else outside(url);
      return { action: 'deny' };
    });
    wc.on('will-navigate', (e) => {
      if (whereTo(e.url, origin) === 'here') return;
      e.preventDefault();
      outside(e.url);
    });
    wc.on('will-redirect', (e) => {
      if (!e.isMainFrame || whereTo(e.url, origin) === 'here') return;
      e.preventDefault();
      // the server's address itself leads elsewhere: say so rather than follow
      if (wc === page && state !== 'open') sorry('other'); else outside(e.url);
    });
    wc.on('will-attach-webview', (e) => e.preventDefault());
    // a page can't keep its window from closing, or the app from quitting
    wc.on('will-prevent-unload', (e) => e.preventDefault());
  };
  const files = new Set<BrowserWindow>();
  /** One of the server's own addresses the page opens beside itself (a file): no preload, no permissions. */
  function openFile(url: string): void {
    if (files.size >= FILE_WINDOWS || !mayOpen()) return;
    const w = new BrowserWindow({
      width: 960, height: 720, title: hostOf(origin), autoHideMenuBar: true, backgroundColor: themeBackground(),
      ...(process.platform === 'linux' ? { icon: appIconPath() } : {}),
      webPreferences: pagePrefs,
    });
    files.add(w);
    w.on('closed', () => files.delete(w));
    hold(w.webContents);
    w.webContents.on('did-fail-load', (_e, code, _d, _u, main) => { if (main && code !== ABORTED) w.destroy(); });
    void w.loadURL(url).catch(() => undefined);
  }
  hold(page);
  limitSession(own, origin, page, (url) => outside(url), (wc) => [...files].find((w) => !w.isDestroyed() && w.webContents === wc));

  /* ------------------------------------------- opening it, and the app's own pages over it */

  const view = new WebContentsView({ webPreferences: LOCAL_PREFS });
  win.contentView.addChildView(view);
  const layout = (): void => { const { width, height } = win.contentView.getBounds(); view.setBounds({ x: 0, y: 0, width, height }); };
  win.on('resize', layout);
  win.contentView.on('bounds-changed', layout);

  let state: 'opening' | 'open' | 'sorry' = 'opening';
  let why: Exclude<Why, 'address'> = 'unreachable';
  /** the address page, over whatever is there */
  let asking: { typed: string; busy?: boolean; why?: Why } | null = null;
  /** counts the address page's looks: one that was left has no say */
  let turn = 0;
  let slow: NodeJS.Timeout | undefined;
  let lastGone = 0;

  const focusFront = (): void => { if (win.isFocused()) (view.getVisible() ? view.webContents : page).focus(); };
  win.on('focus', focusFront);
  const paint = (): void => {
    if (win.isDestroyed()) return;
    const p: LocalPage | null = asking ? { kind: 'address', ...asking, back: true, computer: true }
      : state === 'open' ? null : state === 'sorry' ? { kind: 'sorry', origin, why } : { kind: 'opening', origin };
    if (p) { layout(); showLocal(view.webContents, p); }
    view.setVisible(!!p);
    focusFront();
  };
  function open(): void {
    state = 'opening';
    paint();
    clearTimeout(slow);
    slow = setTimeout(() => { if (state === 'opening') { sorry('unreachable'); page.stop(); } }, OPEN_MS);
    void page.loadURL(`${origin}/`).catch(() => undefined);
  }
  function sorry(because: Exclude<Why, 'address'>): void {
    clearTimeout(slow);
    if (state === 'sorry' && why === because) return;
    log.warn(`own server: the page did not open (${because})`);
    state = 'sorry';
    why = because;
    if (!asking) paint();
  }
  /** Quietly, while it doesn't answer: the page is opened once it does. */
  const again = async (): Promise<void> => {
    if (state !== 'sorry') return;
    const r = await checkHere(origin);
    if (state !== 'sorry' || isQuitting()) return;
    if (r.ok) open(); else if (r.why !== 'address') sorry(r.why);
  };
  setInterval(() => void again(), AGAIN_MS).unref();
  const woke = (): void => { setTimeout(() => void again(), 3000).unref(); };
  powerMonitor.on('resume', woke).on('unlock-screen', woke);

  page.on('did-navigate', (_e, url, status) => {
    // (Chromium's own page for a load that failed: did-fail-load says why)
    if (url.startsWith('chrome-error:') || state === 'sorry') return;
    if (!onServer(url, origin) || status === 421) { sorry('other'); return; }
    if (status >= 500) { sorry('unreachable'); return; }
    clearTimeout(slow);
    if (state === 'open') return;
    state = 'open';
    if (!asking) paint();
  });
  page.on('did-fail-load', (_e, code, description, _url, main) => { if (main && code !== ABORTED) sorry(whyFailed({ message: description })); });
  page.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit' || isQuitting()) return;
    log.warn('own server: the page stopped', d.reason);
    // at once the first time; one that keeps stopping waits its turn
    const soon = Date.now() - lastGone < 60_000;
    lastGone = Date.now();
    if (soon) sorry('unreachable'); else open();
  });

  const ask = (next: typeof asking): void => { turn += 1; asking = next; paint(); };
  const changeServer = (): void => { ask({ typed: hostOf(origin) }); show(); };
  const useComputer = (): void => switchTo({ last: origin, use: 'computer' });
  const reload = (): void => { asking = null; turn += 1; show(); open(); };
  onLocalAction(view.webContents, (a: PageAction) => {
    if (a.do !== 'connect') {
      if (a.do === 'retry') open();
      else if (a.do === 'change') changeServer();
      else if (a.do === 'back') ask(null);
      else useComputer();
      return;
    }
    if (asking?.busy) return;
    const typed = a.address;
    ask({ typed, busy: true });
    const mine = turn;
    void checkHere(typed).then((r) => {
      if (mine !== turn) return;
      if (!r.ok) ask({ typed, why: r.why });
      // another server's page needs a session of its own: the app starts again on it
      else if (r.origin !== origin) switchTo({ last: r.origin, use: 'server' });
      else { ask(null); if (state !== 'open') open(); }
    });
  });

  /* ------------------------------------------------------- the window */

  let shown = false;
  let hinted = false;
  let saving: NodeJS.Timeout | undefined;
  const saveState = (): void => {
    if (!shown || isHeadless() || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
    try { writeFileSync(stateFile(), JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() })); } catch { /* kept at the next change */ }
  };
  for (const change of ['resize', 'move', 'maximize', 'unmaximize'] as const) {
    win.on(change as 'resize', () => { clearTimeout(saving); saving = setTimeout(saveState, 400); });
  }
  show = () => {
    if (win.isDestroyed()) return;
    // the dev harness's window stays invisible and click-through
    if (isHeadless()) { win.setOpacity(0); win.setIgnoreMouseEvents(true); win.showInactive(); return; }
    if (win.isMinimized()) win.restore();
    if (!shown && opening.maximized) win.maximize();
    shown = true;
    win.show();
    if (process.platform === 'darwin') app.focus({ steal: true });
    win.focus();
  };
  win.on('close', (e) => {
    saveState();
    if (isQuitting()) return;
    e.preventDefault();
    win.hide();
    if (process.platform !== 'darwin' && !hinted) { hinted = true; stillRunningHint(); }
  });
  win.on('closed', () => { if (!view.webContents.isDestroyed()) view.webContents.close(); });
  // Windows logoff or shutdown sends no before-quit
  if (process.platform === 'win32') win.on('session-end', () => markQuitting());
  const theme = (): void => { if (!win.isDestroyed()) { win.setBackgroundColor(themeBackground()); view.setBackgroundColor(themeBackground()); } };
  theme();
  nativeTheme.on('updated', theme);
  // the page's one call: a clicked notification brings the window forward
  ipcMain.on('appubot:serverWindowShow', (e) => {
    if (e.sender === page && e.senderFrame && !e.senderFrame.parent && onServer(e.senderFrame.url, origin)) show();
  });

  /* ------------------------------------------------ the menu and the tray */

  const quit = (): void => { markQuitting(); app.quit(); };
  const serverRows: MenuItemConstructorOptions[] = [
    { label: ownText('changeServer'), click: changeServer },
    { label: ownText('useComputer'), click: useComputer },
  ];
  const quitRow: MenuItemConstructorOptions = { label: t('menu.quit', { app: app.getName() }), accelerator: 'CommandOrControl+Q', click: quit };
  const reloadRow: MenuItemConstructorOptions = { label: ownText('reload'), accelerator: 'CommandOrControl+R', click: reload };
  const line: MenuItemConstructorOptions = { type: 'separator' };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    process.platform === 'darwin'
      ? { label: app.getName(), submenu: [{ role: 'about' }, line, ...serverRows, line, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, line, quitRow] }
      : { label: t('menu.file'), submenu: [...serverRows, line, quitRow] },
    { role: 'editMenu' },
    { label: t('menu.view'), submenu: [reloadRow, { role: 'toggleDevTools' }, line, { role: 'resetZoom', label: t('menu.actualSize') }, { role: 'zoomIn' }, { role: 'zoomOut' }, line, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
  ]));
  tray = new Tray(trayIcon());
  tray.setToolTip(`AppuBot · ${hostOf(origin)}`);
  if (process.platform === 'win32') tray.on('click', () => show());
  const login = o.loginItem;
  const trayMenu = (): void => {
    tray?.setContextMenu(Menu.buildFromTemplate([
      { label: hostOf(origin), enabled: false },
      line,
      { label: t('tray.open'), click: () => show() },
      { ...reloadRow, registerAccelerator: false },
      line,
      ...serverRows,
      ...(login ? [{
        label: ownText('atLogin'), type: 'checkbox' as const, checked: login.get(),
        click: () => { try { login.set(!login.get()); } catch (e) { log.warn('setting the login item failed', errMsg(e)); } trayMenu(); },
      }] : []),
      line,
      { ...quitRow, registerAccelerator: false },
    ]));
  };
  trayMenu();

  open();
  // started by the OS at login: stay in the menu bar / tray
  if (!openedAtLogin()) show();
}

/** held here: a collected tray icon goes from the taskbar */
let tray: Tray | null = null;

/** where the server's window was left (window.ts keeps the app's own) */
const stateFile = (): string => join(app.getPath('userData'), 'own-server-window.json');
function readState(): WindowState | null {
  try { return parseWindowState(JSON.parse(readFileSync(stateFile(), 'utf8'))); } catch { return null; }
}

/** Permissions and downloads of the server's session (ownServer.ts decides). */
function limitSession(own: Session, origin: string, page: WebContents, outside: (url: string) => void, fileWindow: (wc: WebContents) => BrowserWindow | undefined): void {
  own.setPermissionRequestHandler((wc, permission, answer, d) => {
    const media = 'mediaTypes' in d ? d.mediaTypes : undefined;
    const yes = wc === page && mayUse({ permission, url: d.requestingUrl, mainFrame: d.isMainFrame, ...(media ? { media } : {}) }, origin);
    // macOS asks the person once for the app itself
    if (yes && permission === 'media' && process.platform === 'darwin') void systemPreferences.askForMediaAccess('microphone').then(answer, () => answer(false));
    else answer(yes);
  });
  own.setPermissionCheckHandler((wc, permission, from, d) => {
    const asked = { permission, mainFrame: d.isMainFrame, ...(d.mediaType ? { media: [d.mediaType] } : {}) };
    return wc === page && mayUse({ ...asked, url: from }, origin) && mayUse({ ...asked, url: d.requestingUrl ?? from }, origin);
  });
  own.setDevicePermissionHandler(() => false);
  const mayAsk = atMost(30, 10_000);
  own.on('will-download', (e, item, wc) => {
    const chain = item.getURLChain();
    // a window opened for what turned out to be a download has nothing to show
    const empty = wc ? fileWindow(wc) : undefined;
    const done = (): void => { if (empty && !empty.isDestroyed() && !empty.webContents.getURL()) empty.destroy(); };
    if (!mayDownload(chain, origin) || !mayAsk()) {
      e.preventDefault();
      if (chain[0]) outside(chain[0]);
      setImmediate(done);
      return;
    }
    // the system's save dialog, always: nothing is written without the person
    item.setSaveDialogOptions({ defaultPath: join(app.getPath('downloads'), downloadName(item.getFilename())) });
    item.once('done', done);
  });
}
