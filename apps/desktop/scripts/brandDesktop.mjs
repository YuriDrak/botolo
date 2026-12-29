// The desktop app as Botolo (electron.vite.botolo.config.ts), over scripts/brand.mjs: what only the app installed on a
// computer has. Its own app ID, so it never meets an installed AppuBot (settings, bots' folder, notifications, login
// item); no `appubot://` links; no updates, version policy or usage analytics of AppuBot's; support at Botolo's own page.
// Every place is named: one that changed upstream stops the build instead of shipping theirs.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAME, brand, brandPage, brandPlugin, swap } from './brand.mjs';

export const APP_ID = 'io.github.yuridrak.botolo.desktop';
export const ISSUES = 'https://github.com/YuriDrak/botolo/issues';
const THEIR_ID = 'ai.appubot.desktop';
const DESKTOP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NOTICES = join(DESKTOP, 'node_modules/.cache/appubot-notices/THIRD_PARTY_NOTICES.txt');

const CHAT_ITEM = "{ label: t('menu.chatWithSarthak'), click: () => { openSupportChat(); } },";
const MAIL_ITEM = "{ label: t('menu.email', { address: 'sarthak@appubot.com' }), click: () => void shell.openExternal('mailto:sarthak@appubot.com') },";
const PAGE_ITEM = `{ label: 'GitHub', click: () => void shell.openExternal('${ISSUES}') },`;

/** file (from the repo's root) → [what is there, what goes in its place] */
const PLACES = {
  main: {
    'apps/desktop/src/main/index.ts': [
      ["app.setName('AppuBot');", `app.setName('${NAME}');`],
      [`const BUNDLE_ID = '${THEIR_ID}';`, `const BUNDLE_ID = '${APP_ID}';`],
      ["join(homedir(), 'AppuBot')", `join(homedir(), '${NAME}')`],
    ],
    'apps/desktop/src/main/core/services/notifications.ts': [[`const BUNDLE_ID = '${THEIR_ID}';`, `const BUNDLE_ID = '${APP_ID}';`]],
    'apps/desktop/src/main/electron/power.ts': [
      [`const APP_ID = '${THEIR_ID}';`, `const APP_ID = '${APP_ID}';`],
      // Windows' Run entry that puts the lid setting back: each app its own
      ["'AppuBotPowerRecovery'", `'${NAME}PowerRecovery'`],
    ],
    'apps/desktop/src/main/core/services/power.ts': [[`'${THEIR_ID}.power-recovery'`, `'${APP_ID}.power-recovery'`]],
    'apps/desktop/src/main/electron/systemAccess.ts': [["'Name=AppuBot',", `'Name=${NAME}',`]],
    // `appubot://` is AppuBot's: never taken, nor given back
    'apps/desktop/src/main/electron/deeplinks.ts': [
      ['if (packaged) return { scheme: APP_SCHEME, claim: true };', 'if (packaged) return { scheme: APP_SCHEME, claim: false };'],
      ['return { scheme: DEV_SCHEME, claim: true, release: APP_SCHEME };', 'return { scheme: DEV_SCHEME, claim: false };'],
    ],
    'apps/desktop/src/main/electron/appUpdater.ts': [
      ["import { VERSION_POLICY_URL } from '@appubot/chat-core';", ''],
      ['export { VERSION_POLICY_URL };', "export const VERSION_POLICY_URL = '';"],
      ['= import.meta.env.MAIN_VITE_DATABUDDY_CLIENT_ID;', '= undefined;'],
      ["if (!app.isPackaged || !existsSync(join(process.resourcesPath, 'app-update.yml'))) return undefined;", 'return undefined;'],
    ],
    'apps/desktop/src/main/electron/window.ts': [
      ["title: 'AppuBot',", `title: '${NAME}',`],
      ["join(app.getAppPath(), 'resources', 'icon.png')", "join(app.getAppPath(), '..', '..', 'brand', 'icon.png')"],
    ],
    // the glyph (macOS, or where the icon's file is missing): two round eyes over a nose
    'apps/desktop/src/main/electron/trayGlyph.ts': [
      ['return inTile(x, y) && !inEye(x, y);', 'return inTile(x, y) && Math.hypot(Math.abs(x - 512) - 190, y - 420) > 80 && Math.hypot((x - 512) / 150, (y - 660) / 110) > 1;'],
    ],
    'apps/desktop/src/main/electron/tray.ts': [
      [CHAT_ITEM, PAGE_ITEM], [MAIL_ITEM, ''],
      ["{ label: 'appu.bot', click: () => void shell.openExternal(SITE_URL) },", ''],
    ],
    'apps/desktop/src/main/electron/menu.ts': [[CHAT_ITEM, PAGE_ITEM], [MAIL_ITEM, '']],
    // the assistant answers to its name here too
    'apps/desktop/src/main/core/services/heyAppu/route.ts': [['?appu$|', '?(?:appu|bolo)$|']],
    'apps/desktop/src/main/core/services/heyAppu/stopWords.ts': [["'hey appu', 'ok appu',", "'hey bolo', 'ok bolo', 'okay bolo', 'bolo', 'hey appu', 'ok appu',"]],
    'apps/desktop/src/main/core/services/heyAppu/instant.ts': [['|hey appu|', '|hey bolo|ok bolo|okay bolo|hey appu|']],
    // usage analytics have nowhere to go, should anything still ask for them
    'packages/protocol/src/util.ts': [["'https://basket.databuddy.cc'", "''"]],
    // a count of the Marketplace's adds, kept by appu.bot
    'packages/chat-core/src/directory.ts': [['if (!BOT_SLUG.test(slug)) return;\n  await fetchFn(', 'return;\n  await fetchFn(']],
  },
  renderer: {
    // the support chat and the star are AppuBot's authors'
    'apps/desktop/src/renderer/src/features/support/support.ts': [
      ['export function openSupport(): void {', `export function openSupport(): void { void native().openExternal('${ISSUES}'); return;`],
      ['export function emailSupport(): void {', `export function emailSupport(): void { void native().openExternal('${ISSUES}'); return;`],
    ],
    'apps/desktop/src/renderer/src/features/promo/StarPrompt.tsx': [['const api = native().githubStar;', 'const api = undefined as ReturnType<typeof native>["githubStar"];']],
  },
  preload: {},
};
/** files scripts/brand.mjs puts Botolo's face in: they have to be there too */
const FACES = {
  main: ['packages/chat-core/src/botRig.ts', 'apps/desktop/src/renderer/src/components/ui/botSolid.ts'],
  renderer: [
    'packages/chat-core/src/botRig.ts', 'packages/chat-core/src/providers.ts',
    ...['ui/botSolid.ts', 'ui/Logo.tsx', 'layout/EmptyPage.tsx'].map((f) => `apps/desktop/src/renderer/src/components/${f}`),
    ...['headerArt.ts', 'WhatsNew.tsx'].map((f) => `apps/desktop/src/renderer/src/features/whatsNew/${f}`),
  ],
  preload: [],
};
const ROOT = resolve(DESKTOP, '../..');

/** The first plugins of each of the three builds. */
export function desktopBrand(target) {
  const places = PLACES[target];
  const due = new Set([...Object.keys(places), ...FACES[target]]);
  return [{
    name: 'botolo-desktop',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0];
      if (!file.startsWith(ROOT) || file.includes('/node_modules/')) return null;
      const name = file.slice(ROOT.length + 1);
      due.delete(name);
      if (!/\.tsx?$/.test(file)) return null;
      for (const [from, to] of places[name] ?? []) code = swap(code, name, from, to);
      return /^packages\/(?:protocol|client)\//.test(name) ? code : code.replaceAll('~/AppuBot', `~/${NAME}`);
    },
    buildEnd(error) {
      if (!error && due.size) throw new Error(`Botolo's own can't be put in, not part of the ${target} build any more: ${[...due].join(', ')}`);
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const page = brandPage(html);
        if (!page.includes(`<title>${NAME}</title>`)) throw new Error('index.html changed: Botolo’s page can’t be made from it');
        return page;
      },
    },
  }, brandPlugin()];
}

/** Main's last plugin: the bots' tools beside the app, with the name in them. */
export const brandedBridge = (outDir) => ({
  name: 'botolo-bridge',
  writeBundle() {
    mkdirSync(join(outDir, 'bridge'), { recursive: true });
    for (const f of ['bridge.mjs', 'outside.mjs']) {
      const code = brand(readFileSync(join(ROOT, 'packages/mcp-bridge/dist', f), 'utf8'));
      writeFileSync(join(outDir, 'bridge', f), code.replaceAll('the AppuBot app', `the ${NAME} app`));
    }
  },
});

/** After startMark (scripts/startMark.mjs): the window's start screen, made from web.html, with Botolo's face. The icon goes in whole: the script runs before anything else. */
export const brandedStart = () => ({
  name: 'botolo-start',
  generateBundle: {
    order: 'post',
    handler(_o, bundle) {
      const start = bundle['start.js'];
      if (!start) throw new Error('start.js is gone: Botolo’s start screen can’t be made from it');
      const icon = `data:image/svg+xml;base64,${readFileSync(join(ROOT, 'brand/icon.svg')).toString('base64')}`;
      const code = swap(String(start.source), 'start.js', 'border-radius: 23%; background: #F28327;', `border-radius: 22%; background: url(${icon}) center / cover;`);
      start.source = brand(swap(code, 'start.js', '<i class=\\"appu-eye\\"></i><i class=\\"appu-eye\\"></i>', ''));
    },
  },
});

/** The renderer's last plugin: the notices every build writes (scripts/notices.mjs), with the name in them. */
export const brandedNotices = (outDir) => ({
  name: 'botolo-notices',
  closeBundle() {
    writeFileSync(join(outDir, 'THIRD_PARTY_NOTICES.txt'), brand(readFileSync(NOTICES, 'utf8')).replaceAll('PORTED INTO APPUBOT', `PORTED INTO ${NAME.toUpperCase()}`));
  },
});
