// What a build of Botolo's desktop app must not carry: AppuBot's name where it isn't about AppuBot's own service, its app
// ID, icon and pictures, its updates, version policy and usage analytics, and its `appubot://` links.
//   node scripts/check-botolo.mjs         after a build: out-botolo (`pnpm build:botolo` runs it)
// electron-builder.botolo.yml's afterPack runs it too, on the packaged app before its installers are made.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_ID } from './brandDesktop.mjs';
import cuaDriver from './cua-driver.mjs';

const DESKTOP = resolve(import.meta.dirname, '..');
const OUT = join(DESKTOP, 'out-botolo');

const walk = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)) : []);
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** AppuBot's own pictures: none of them, under any name */
const theirArt = () => new Map([
  ...walk(join(DESKTOP, 'resources')).filter((f) => /\.(png|svg|bmp|tiff|icns|car)$/.test(f)),
  ...walk(join(DESKTOP, 'src/renderer/src/features/whatsNew')).filter((f) => /\.(webp|mp4)$/.test(f)),
  ...['app-icon.png', 'touch-icon.png'].map((f) => join(DESKTOP, 'src/renderer/src/assets', f)).filter(existsSync),
].map((f) => [hash(f), relative(DESKTOP, f)]));

/** never, wherever it stands */
const NEVER = [
  [/ai\.appubot\.desktop/, 'AppuBot’s app ID'],
  [/raw\.githubusercontent\.com\/sarthakguptadev/, 'AppuBot’s version policy'],
  [/databuddy/i, 'AppuBot’s usage analytics'],
  [/sarthakguptadev\/appubot\/releases/i, 'AppuBot’s releases'],
  [/["'`]AppuBot["'`](?!,"?x"?:"appudotbot")/, 'the name on its own'],
  [/Name=AppuBot|<title>AppuBot|AppuBotPowerRecovery/, 'the name in the system'],
  [/class(?:Name:|=\\?)"appu-eye/, 'the drawn face'],
];
/** and in main's code */
const NEVER_MAIN = [
  [/scheme:[\w$]+,claim:!0/, 'takes appubot:// links'],
  [/mailto:sarthak@appubot\.com/, 'support by AppuBot’s author'],
];

/** where "AppuBot" says what is true: their account, cloud, phone app, gift, Marketplace and repository, and code nobody reads */
const TRUE = [
  /AppuBot(?:’s)? (?:account|Connect|Cloud|AI\b|computers?\b|apps?\b|for (?:iPhone|Android|mobile)|Launch Gift)/, /\bin to AppuBot/, /AppuBot on (?:your|the) (?:phone|device)/, /AppuBot closed there/,
  /"name":"AppuBot","x":"appudotbot"/, /sarthakguptadev\/AppuBot/, /awake with AppuBot open/, /Billing in AppuBot on your computer/, /Update the AppuBot app/, /Wi-Fi AppuBot only talks/,
  /readable only by AppuBot there/, /AppuBot brings it back/, /reached AppuBot, which is finishing/, /If you copied AppuBot’s data/, /(?:newer|older) AppuBot\. Update/, /\(update AppuBot\?\)/,
  /Couldn’t reach AppuBot\. Check/, /AppuBot isn’t answering right now/, /couldn’t read AppuBot’s answer\. Update AppuBot/,
  /AppuBot(?:FormBoundary|Foreground)/, /\/Applications\/AppuBot\.app/, /"~\/AppuBot"/, /\\bAppuBot\(/, /`AppuBot\/(?:\$\{| )/, /"AppuBot\/ +your bots/,
  // What's new: AppuBot's own releases, told as they were
  /(?:title|description|summary):"(?:[^"\\]|\\.)*AppuBot/,
];

/** The text's own leftovers. The other languages follow the English one (scripts/brand.mjs), so only that is read. */
function leftovers(name, text) {
  const found = [];
  for (const [re, what] of [...NEVER, ...(name.startsWith('main/') ? NEVER_MAIN : [])]) {
    const m = re.exec(text);
    if (m) found.push(`${name}: ${what}: ${text.slice(Math.max(0, m.index - 60), m.index + 80).replace(/\s+/g, ' ')}`);
  }
  if (/(?:^|\/)(?:ar|bn|de|es|fr|hi|id|it|ja|ko|nl|pl|pt-BR|ru|th|tr|uk|vi|zh-CN)-[\w-]+\.js$/.test(name)) return found;
  const fine = new Set();
  for (const re of TRUE) for (const m of text.matchAll(new RegExp(re.source, 'g'))) for (const at of m[0].matchAll(/AppuBot/g)) fine.add(m.index + at.index);
  for (const m of text.matchAll(/AppuBot/g)) if (!fine.has(m.index)) found.push(`${name}: ${text.slice(Math.max(0, m.index - 60), m.index + 60).replace(/\s+/g, ' ')}`);
  return found;
}

export function checkBuild(out = OUT) {
  const art = theirArt();
  const found = [];
  for (const need of ['main/index.js', 'main/voiceHost.js', 'main/memoryWorker.js', 'preload/index.js', 'preload/supportChat.js', 'preload/serverWindow.js', 'renderer/index.html', 'bridge/bridge.mjs', 'bridge/outside.mjs', 'THIRD_PARTY_NOTICES.txt']) {
    if (!existsSync(join(out, need))) found.push(`${need} isn't there`);
  }
  for (const file of walk(out)) {
    const name = relative(out, file).replaceAll('\\', '/');
    if (art.has(hash(file))) found.push(`${name}: AppuBot's ${art.get(hash(file))}`);
    if (!/\.(js|mjs|css|html|svg|json)$/.test(name)) continue;
    const text = readFileSync(file, 'utf8');
    found.push(...leftovers(name, text));
    // a sandboxed preload can't load a second file
    if (name.startsWith('preload/') && /require\(["'`]\.{1,2}\//.test(text)) found.push(`${name}: isn't one file`);
  }
  const main = existsSync(join(out, 'main/index.js')) ? readFileSync(join(out, 'main/index.js'), 'utf8') : '';
  for (const [want, what] of [[APP_ID, 'the app ID'], ['setName("Botolo")', 'the app’s name'], [',"Botolo")', 'the bots’ folder']]) if (!main.includes(want)) found.push(`main/index.js: no ${what} (${want})`);
  if (found.length) throw new Error(`Botolo's build carries what it must not:\n  ${found.join('\n  ')}`);
}

/** app.asar's list of files, and one of them (the format: a pickled JSON header, then the files end to end). */
function readAsar(file) {
  const fd = openSync(file, 'r');
  const read = (length, at) => { const b = Buffer.alloc(length); readSync(fd, b, 0, length, at); return b; };
  const sizes = read(16, 0);
  const header = JSON.parse(read(sizes.readUInt32LE(12), 16).toString('utf8'));
  const base = 8 + sizes.readUInt32LE(4);
  const node = (path) => path.split('/').reduce((n, part) => n?.files?.[part], header);
  return { has: (path) => !!node(path), text: (path) => { const n = node(path); return read(n.size, base + Number(n.offset)).toString('utf8'); }, close: () => closeSync(fd) };
}

const NATIVE = {
  linux: ['@duckdb/node-bindings-linux-x64', '@trycua/cua-driver-linux-x64-gnu', '@ubjs/node-linux-x64-gnu', 'sherpa-onnx-linux-x64', 'uiohook-napi/prebuilds/linux-x64'],
  win32: ['@duckdb/node-bindings-win32-x64', '@trycua/cua-driver-win32-x64-msvc', '@ubjs/node-win32-x64-msvc', 'sherpa-onnx-win-x64', 'uiohook-napi/prebuilds/win32-x64'],
};

/** electron-builder's afterPack: what AppuBot's own does there (cua-driver.mjs), then a look at the app as packaged. */
export default async function checkPackage(context) {
  await cuaDriver(context);
  const { appOutDir, electronPlatformName: os, packager } = context;
  checkBuild();
  const resources = join(appOutDir, 'resources');
  const found = [];
  if (existsSync(join(resources, 'app-update.yml'))) found.push('app-update.yml: it would update itself');
  const art = theirArt();
  for (const f of walk(appOutDir).filter((x) => /\.(png|ico|svg|bmp)$/.test(x))) if (art.has(hash(f))) found.push(`${relative(appOutDir, f)}: AppuBot's ${art.get(hash(f))}`);
  for (const f of ['icon.png', 'LICENSE.txt', 'NOTICE.txt', 'CHANGES.md', 'THIRD_PARTY_NOTICES.txt', 'bridge/bridge.mjs', 'bridge/outside.mjs']) if (!existsSync(join(resources, f))) found.push(`resources/${f} isn't there`);
  const asar = readAsar(join(resources, 'app.asar'));
  try {
    const pkg = JSON.parse(asar.text('package.json'));
    for (const [key, want] of Object.entries({ name: 'botolo', productName: 'Botolo', desktopName: 'botolo.desktop', version: packager.appInfo.version })) if (pkg[key] !== want) found.push(`package.json: ${key} is ${pkg[key]}, not ${want}`);
    for (const f of ['out/main/index.js', 'out/preload/index.js', 'out/preload/serverWindow.js', 'out/renderer/index.html']) if (!asar.has(f)) found.push(`app.asar: no ${f}`);
    // run by other processes, which don't read inside app.asar
    for (const f of ['voiceHost.js', 'memoryWorker.js', 'ort-wasm-simd-threaded.wasm', 'chunks']) if (!existsSync(join(resources, 'app.asar.unpacked/out/main', f))) found.push(`out/main/${f} isn't unpacked beside app.asar`);
    for (const f of ['src', 'scripts', 'resources', 'out-botolo', 'out/server', 'out/selfhost']) if (asar.has(f)) found.push(`app.asar: ${f} has no place in it`);
    for (const [on, list] of Object.entries(NATIVE)) for (const m of list) {
      if (asar.has(`node_modules/${m}`) !== (on === os)) found.push(`app.asar: ${m} ${on === os ? 'isn’t there' : 'is another system’s'}`);
      else if (on === os && !existsSync(join(resources, 'app.asar.unpacked/node_modules', m))) found.push(`${m} isn't unpacked beside app.asar`);
    }
  } finally { asar.close(); }
  if (found.length) throw new Error(`Botolo's package isn't right:\n  ${found.join('\n  ')}`);
  console.log('  • Botolo: nothing of AppuBot’s in the package');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try { checkBuild(); console.log('out-botolo: nothing of AppuBot’s left in it'); } catch (e) { console.error(e.message); process.exit(1); }
}
