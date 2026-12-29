// Botolo's own name, icon and face over AppuBot's code (TRADEMARKS.md asks that of every build that isn't theirs). The
// source keeps its names, so upstream's changes still merge; the self-hosted server's builds put these in as they
// compile. "AppuBot" stays where it is true: their account, AppuBot Connect, their cloud and their phone app.
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const NAME = 'Botolo';
/** the first bot, "Appu" in the source */
export const BOT = 'Bolo';
// (import.meta.url, not .dirname: electron-vite bundles its config and puts back only that one)
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const ICON = join(ROOT, 'brand/icon.svg');

const THEIRS = /AppuBot(?:’s)? (?:account|Connect|Cloud|AI\b|computer|apps?\b|for (?:iPhone|Android|mobile))|\bin to AppuBot|AppuBot on your phone|AppuBot closed there|Launch Gift|Google Play|App Store/;

/** Text with the name put in. Not in an address, a path or a longer identifier. */
export const brand = (s) => s
  .replace(/(?<![\w/@.#-]|\bin to )AppuBot(?![\w/]|-[a-z0-9]|\.\w| (?:account|Connect|Cloud|AI\b|computer|apps?\b))/g, NAME)
  .replace(/(?<![\w/@.#-])Appu(?![\w/]|-[a-z0-9]|\.\w)/g, BOT);
/** the same for code: a text that means AppuBot's own service keeps it */
const brandCode = (s) => s.split('\n').map((l) => (THEIRS.test(l) ? l : brand(l))).join('\n');

const LINE = /^(\s*['"]([^'"]+)['"]:\s*)(.*)$/;
/** a text about the window's own gateway, or the app where this one runs: Botolo's, whatever THEIRS says */
const ours = (key, text) => (/^nav\.conn\./.test(key) && !text.includes('AppuBot computer')) || key === 'shared.messageInfo.computer.note' || key.startsWith('onboarding.heard.')
  || /AppuBot app on (?:\{yourMachine\}|that computer|your computer)/.test(text);

/** One language of the app's texts: which ones keep the name is decided on the English one, for all of them. */
function brandTexts(code, file) {
  const theirs = new Set(), all = new Set();
  for (const l of readFileSync(join(dirname(file), 'en.ts'), 'utf8').split('\n')) {
    const m = LINE.exec(l);
    if (m && ours(m[2], m[3])) all.add(m[2]);
    else if (m && THEIRS.test(m[3])) theirs.add(m[2]);
  }
  return code.split('\n').map((l) => {
    const m = LINE.exec(l);
    if (m && all.has(m[2])) return m[1] + m[3].replace(/(?<![\w/@.])AppuBot(?=[a-ząęćłńóśźżğışçöü]{1,4}\b)/g, 'Botol').replace(/(?<![\w/@.])AppuBot(?![\w/]|\.\w)/g, NAME);
    // (languages that end words: "AppuBota", "AppuBotu")
    return !m || theirs.has(m[2]) ? l : m[1] + brand(m[3].replace(/(?<![\w/@.])AppuBot(?=[a-ząęćłńóśźżğışçöü]{1,4}\b)/g, 'Botol').replace(/(?<![\w/@.])AppuBot(?=’|'|")/g, NAME));
  }).join('\n');
}

export const swap = (code, id, from, to) => {
  if (!code.includes(from)) throw new Error(`${id} changed: Botolo's own can't be put in (${from})`);
  return code.replace(from, () => to);
};

/** Botolo's face: two small round eyes over a nose, moving as the original's do. */
function brandFace(code, file) {
  const name = basename(file);
  if (name === 'botRig.ts') {
    code = swap(code, name, 'export function botBoxPath(', `/** a round eye in the middle of an eye's box, flat when it blinks */
export function botDogEye(b: BotFaceBox): string {
  const rx = (b.x1 - b.x0) * 0.46, ry = Math.min((b.x1 - b.x0) * 0.5, (b.y1 - b.y0) / 2), x = (b.x0 + b.x1) / 2, y = (b.y0 + b.y1) / 2 - (b.x1 - b.x0) * 0.35;
  return 'M' + f(x - rx) + ' ' + f(y) + 'a' + f(rx) + ' ' + f(ry) + ' 0 1 0 ' + f(2 * rx) + ' 0a' + f(rx) + ' ' + f(ry) + ' 0 1 0 ' + f(-2 * rx) + ' 0Z';
}
/** the nose, under and between the eyes */
export function botDogNose(v: BotFaceView): string {
  const [l, r] = v.eyes;
  const w = Math.max(l.x1 - l.x0, r.x1 - r.x0) * 0.95, x = (l.x0 + r.x1) / 2, y = (l.y0 + l.y1) / 2 + w * (0.75 + 0.75 * (1 - v.open));
  return 'M' + f(x - w) + ' ' + f(y) + 'C' + f(x - w) + ' ' + f(y - w * 0.75) + ' ' + f(x + w) + ' ' + f(y - w * 0.75) + ' ' + f(x + w) + ' ' + f(y)
    + 'C' + f(x + w) + ' ' + f(y + w * 0.6) + ' ' + f(x + w * 0.35) + ' ' + f(y + w * 1.05) + ' ' + f(x) + ' ' + f(y + w * 1.05)
    + 'C' + f(x - w * 0.35) + ' ' + f(y + w * 1.05) + ' ' + f(x - w) + ' ' + f(y + w * 0.6) + ' ' + f(x - w) + ' ' + f(y) + 'Z';
}
export function botBoxPath(`);
    code = swap(code, name, "'', botBoxPath(view.eyes[0]), botBoxPath(view.eyes[1])", "'', botDogEye(view.eyes[0]), botDogEye(view.eyes[1])");
    return swap(code, name, "  set(1, f.eyes[0], 'd');", "  if (f.last[1] !== vals[1] || f.last[2] !== vals[2]) f.nose?.setAttribute('d', botDogNose(view));\n  set(1, f.eyes[0], 'd');")
      .replace('export interface BotFaceNodes {', 'export interface BotFaceNodes { nose?: Attr | null;');
  }
  if (name === 'botSolid.ts') {
    code = swap(code, name, 'botBoxPath,', 'botDogEye, botDogNose,');
    code = swap(code, name, 'botBoxPath(e)', 'botDogEye(e)');
    code = swap(code, name, "+ eyes + rings", "+ eyes + '<path class=\"ab-bot-nose\" d=\"' + botDogNose(view) + '\" fill=\"' + attr(look.eye) + '\"/>' + rings");
    return swap(code, name, '  return {\n    eyes:', "  return {\n    nose: root.querySelector('.ab-bot-nose'),\n    eyes:");
  }
  // what stands there while the window starts: the icon, in place of the original's drawn face
  if (name === 'Connection.tsx') return swap(code, name, '<div className="splash-appu-eyes"><span className="splash-appu-eye" /><span className="splash-appu-eye" /></div>', '<Logo size={64} />');
  // AppuBot AI's mark is their icon: that agent gets its initials, as any without a mark does
  if (name === 'providers.ts' && file.includes('/chat-core/')) return swap(code, name, 'if (id === CLOUD_AI_ID) return APPUBOT;', 'if (id === CLOUD_AI_ID) return undefined;');
  // What's new: its pictures and film show the original's icon; the drawn stand-ins, with Botolo's, take their place
  if (name === 'headerArt.ts') return swap(code, name, "import.meta.glob<string>('./headers/*.webp', { eager: true, query: '?url', import: 'default' })", '{}').replace('const FILES =', 'const FILES: Record<string, string> =');
  if (name === 'WhatsNew.tsx') return swap(code, name, "import rebrandFilm from './media/rebrand.mp4';", "const rebrandFilm = '';");
  if (name === 'EmptyPage.tsx') return swap(code, name, '{[8.4, 15.6].map((x) => <ellipse key={x} cx={x} cy="11" rx="1.7" ry="2.5" fill="var(--empty-eye, #fff)" />)}',
    '{[8.4, 15.6].map((x) => <circle key={x} cx={x} cy="10" r="1.6" fill="var(--empty-eye, #fff)" />)}<ellipse cx="12" cy="14.6" rx="2.2" ry="1.6" fill="var(--empty-eye, #fff)" />');
  return code;
}

/** What the window says when its gateway is gone (the rest of that package is the wire's). */
const brandClient = (code, file) => (basename(file) !== 'gatewayClient.ts' ? null
  : [["'Disconnected from AppuBot'", `'Disconnected from ${NAME}'`], ["'Not connected to AppuBot'", `'Not connected to ${NAME}'`], ["'AppuBot on the computer is", `'${NAME} on the computer is`], ['too old for AppuBot on', `too old for ${NAME} on`]]
    .reduce((c, [from, to]) => swap(c, 'gatewayClient.ts', from, to).replaceAll(from, to), code));

/** splash.css: the same little hop, without the drawn tile and eyes */
const SPLASH = `.splash-appu { width: var(--s); height: var(--s); animation: splash-hop 2.4s cubic-bezier(.37, 0, .63, 1) infinite; transform-origin: 50% 100%; }
@keyframes splash-hop {
  0%, 42%, 74%, 100% { transform: translateY(0); }
  58% { transform: translateY(-14%); }
}
@media (prefers-reduced-motion: reduce) { .splash-appu { animation: none; } }
`;

const LOGO = `import { cn } from './cn';
import icon from ${JSON.stringify(ICON + '?url&no-inline')};
export function Logo({ size = 40, className }: { size?: number; className?: string }) {
  return <img src={icon} width={size} height={size} alt="${NAME}" draggable={false} className={className} />;
}
export const LogoMark = Logo;
export function FlatLogo({ size = 40, className }: { size?: number; className?: string }) {
  return <span aria-hidden className={cn('flex shrink-0', className)} style={{ width: size, height: size }}><Logo size={size} /></span>;
}
`;

/** The page's own html: its title, icons, and the mark that stands there while the app loads. */
export function brandPage(html) {
  const page = brand(html)
    .replace(/href="[^"]*(?:app-icon\.png|touch-icon\.png|favicon\.svg)"/g, (m) => (m.includes('touch') ? 'href="/brand/touch-icon.png"' : 'href="/brand/icon.svg"'))
    .replace('type="image/png" href="/brand/icon.svg"', 'type="image/svg+xml" href="/brand/icon.svg"')
    .replace('border-radius: 23%; background: #F28327;', 'border-radius: 22%; background: url(/brand/icon.svg) center / cover;')
    .replace('<i class="appu-eye"></i><i class="appu-eye"></i>', '');
  if (page.includes('#F28327') || page.includes('app-icon') || page.includes('appu-eye"')) throw new Error('web.html changed: Botolo’s page can’t be made from it');
  return page;
}

/** For the server's and its page's Vite builds. `page`: the icons go beside the page too. */
export function brandPlugin({ page = false } = {}) {
  return {
    name: 'botolo-brand',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0];
      if (!file.startsWith(ROOT) || file.includes('/node_modules/')) return null;
      if (/\/components\/layout\/splash\.css$/.test(file)) return SPLASH;
      if (/\/chat-core\/src\/credits\.json$/.test(file)) return brand(code);
      if (!/\.tsx?$/.test(file)) return null;
      if (/\/components\/ui\/Logo\.tsx$/.test(file)) return LOGO;
      if (/\/i18n\/areas\/[^/]+\/[\w-]+\.ts$/.test(file)) return brandTexts(code, file);
      // what goes over the wire to AppuBot's own service and phone app stays as it is
      if (/\/packages\/protocol\//.test(file)) return null;
      if (/\/packages\/client\//.test(file)) return brandClient(code, file);
      return brandCode(brandFace(code, file));
    },
    generateBundle(_o, bundle) {
      if (!page) return;
      for (const name of ['icon.svg', 'touch-icon.png', 'icon.png']) this.emitFile({ type: 'asset', fileName: `brand/${name}`, source: readFileSync(join(ROOT, 'brand', name)) });
      for (const [name, f] of Object.entries(bundle)) if (f.type === 'asset' && /recover[\w-]*\.js$/.test(name)) f.source = brand(String(f.source));
    },
  };
}
