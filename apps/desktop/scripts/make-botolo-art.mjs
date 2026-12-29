// Botolo's icons and installer pictures for the desktop packages (electron-builder.botolo.yml), drawn from brand/icon.svg
// into brand/desktop: `icons/<size>x<size>.png` (Linux), `icon.ico` (Windows), and the NSIS installer's sidebar and header
// (24-bit BMPs, as it takes). Needs a Chromium (CHROMIUM, else `chromium`) and ImageMagick (`magick`). Run it again only
// when the icon changes: node scripts/make-botolo-art.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DESKTOP = resolve(import.meta.dirname, '..');
const BRAND = resolve(DESKTOP, '../../brand');
const OUT = join(BRAND, 'desktop');
const FONT = join(DESKTOP, 'node_modules/@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2');
const icon = `data:image/svg+xml;base64,${readFileSync(join(BRAND, 'icon.svg')).toString('base64')}`;
const work = mkdtempSync(join(tmpdir(), 'botolo-art-'));

/** a page of w × h pixels as a PNG */
function draw(name, w, h, body, background = '00000000') {
  const html = join(work, `${name}.html`), png = join(work, `${name}.png`);
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: 'Instrument Sans'; src: url('${pathToFileURL(FONT).href}') format('woff2'); font-weight: 400 700; }
html, body { margin: 0; } body { width: ${w}px; height: ${h}px; position: relative; overflow: hidden; font-family: 'Instrument Sans', sans-serif; } * { position: absolute; }
</style><body>${body}</body>`);
  // (a window wider than any smallest size Chromium holds to; the picture is cut out of it)
  execFileSync(process.env.CHROMIUM ?? 'chromium', ['--headless', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', `--user-data-dir=${join(work, 'profile')}`,
    '--force-device-scale-factor=1', `--default-background-color=${background}`, '--window-size=1100,1100', `--screenshot=${png}`, pathToFileURL(html).href], { stdio: 'ignore' });
  execFileSync('magick', [png, '-crop', `${w}x${h}+0+0`, '+repage', png]);
  return png;
}

try {
  mkdirSync(join(OUT, 'icons'), { recursive: true });
  const big = draw('icon', 1024, 1024, `<img src="${icon}" width="1024" height="1024">`);
  const sizes = [16, 24, 32, 48, 64, 128, 256, 512];
  for (const s of sizes) execFileSync('magick', [big, '-resize', `${s}x${s}`, '-strip', `PNG32:${join(OUT, 'icons', `${s}x${s}.png`)}`]);
  execFileSync('magick', [...sizes.filter((s) => s <= 256).map((s) => join(OUT, 'icons', `${s}x${s}.png`)), join(OUT, 'icon.ico')]);

  const bmp = (png, name) => execFileSync('magick', [png, '-background', 'white', '-alpha', 'remove', '-alpha', 'off', '-type', 'TrueColor', `BMP3:${join(OUT, name)}`]);
  bmp(draw('sidebar', 164, 314, `<div style="inset:0;background:linear-gradient(180deg,#1f5f55,#123c36)"></div>
<img src="${icon}" style="left:42px;top:66px;width:80px;height:80px;border-radius:18px;box-shadow:0 0 0 2px rgba(244,227,200,.35)">
<div style="left:0;right:0;top:166px;text-align:center;font-size:22px;font-weight:650;color:#f4e3c8">Botolo</div>
<div style="left:14px;right:14px;top:198px;text-align:center;font-size:11.5px;line-height:1.4;color:rgba(244,227,200,.75)">Your bots, on your own server or this computer</div>`), 'installerSidebar.bmp');
  bmp(draw('header', 150, 57, `<div style="inset:0;background:#fff"></div>
<img src="${icon}" style="right:11px;top:11px;width:35px;height:35px">
<div style="right:55px;top:18px;font-size:16px;line-height:20px;font-weight:650;color:#1f5f55">Botolo</div>`), 'installerHeader.bmp');
} finally {
  rmSync(work, { recursive: true, force: true });
}
