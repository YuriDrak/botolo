// What differs by OS in the window: the machine's name in copy ("this Mac" / "this PC"), the file manager, shortcut
// labels (⌘ on macOS, Ctrl elsewhere), computer use's permissions (macOS only) and the macOS-only features (lid mode).
import { computerUseSupported, fileManagerName, machineName } from '@appubot/protocol';
import { native } from './native';
import { t } from '@appubot/chat-core';

export const PLATFORM = native().platform;
export const IS_MAC = PLATFORM === 'darwin';
/** the web build (appu.bot/app): a browser tab, with no window chrome of its own and no Mac of its own */
export const IS_WEB = import.meta.env.VITE_APPUBOT_WEB === '1';
/**
 * The web page of the person's own server (vite.selfhost.config.ts): in a browser as the web build is (`IS_WEB` too), but
 * the window of that server's own gateway, as the desktop app's is of its computer's. What belongs to appu.bot's account
 * site (no computer of its own, plans, support) asks `IS_WEB && !IS_SELFHOST`.
 */
export const IS_SELFHOST = import.meta.env.VITE_APPUBOT_SELFHOST === '1';
/** the OS of the computer the bots run on: a server's is Linux, whatever the browser is on (`PLATFORM`) */
export const MACHINE_OS = IS_SELFHOST ? 'linux' : PLATFORM;
/** the desktop app's own macOS window: traffic lights at its top left, vibrancy behind it (never a browser tab) */
export const MAC_WINDOW = IS_MAC && !IS_WEB;
/** "Mac", "PC" or "computer"; "server" on a server's own page */
export const MACHINE = IS_SELFHOST ? 'server' : machineName(PLATFORM);
/** "this Mac", "this PC", "this computer", "this server" */
export const THIS_MACHINE = `this ${MACHINE}`;
/** bots see and use the user's apps: macOS, Windows and Linux (a server has no screen to use) */
export const COMPUTER_USE = !IS_SELFHOST && computerUseSupported(PLATFORM);
/** teach mode (a bot watches the user do a task and saves it as a skill): wherever computer use is */
export const TEACH = COMPUTER_USE;
/** computer use needs the user's grants (Accessibility, Screen Recording): macOS only, Windows and Linux ask for none */
export const COMPUTER_PERMISSIONS = COMPUTER_USE && IS_MAC;
/** "Show in Finder", "Show in File Explorer", "Show in folder" */
export const SHOW_IN_FOLDER = PLATFORM === 'linux' ? 'Show in folder' : `Show in ${fileManagerName(PLATFORM)}`;
/** a shortcut's label: `shortcut('N')` is ⌘N on macOS, Ctrl+N elsewhere */
export const shortcut = (key: string): string => (IS_MAC ? `⌘${key}` : `Ctrl+${key}`);
/** where agent logins and installs run: macOS's Terminal app, a terminal window elsewhere, in the interface's language */
export const terminalLabel = (): string => (IS_MAC ? 'Terminal' : t('app.theTerminal'));
