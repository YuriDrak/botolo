/**
 * The built app (`webDir`) for a signed-in browser. Only plain files that really are inside the folder: no `..`, no dot
 * files, no link that leads out. An app path that is no file gets the app's page (web.html or index.html).
 */
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { extname, join, sep } from 'node:path';
import { appHeaders, type Headers } from './policy';

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  json: 'application/json', map: 'application/json', webmanifest: 'application/manifest+json', txt: 'text/plain; charset=utf-8', wasm: 'application/wasm',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', ico: 'image/x-icon',
  woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm',
};
/** Vite's names with a hash of the content (`main-B1x_9aZk.js`), which never change; `recover-v2.js` beside them has none */
const HASHED = /\/assets\/(?:.*[-.])(?=[\w-]*[A-Z0-9_])[\w-]{8}\.\w+$/;

export type UiAnswer = { status: 200 | 304; headers: Headers; file?: string; body?: string } | null;

export class Ui {
  private page: { stamp: string; html: string; headers: Headers } | null = null;

  constructor(private dir: string, private origin: string) {}

  private fileAt(pathname: string): string | null {
    let path: string;
    try { path = decodeURIComponent(pathname); } catch { return null; }
    if (/[\\\0]/.test(path) || path.split('/').some((s) => s.startsWith('.'))) return null;
    try {
      const root = realpathSync(this.dir);
      const file = realpathSync(join(root, path));
      return file.startsWith(root + sep) && statSync(file).isFile() ? file : null;
    } catch { return null; }
  }

  /** the app's page, with the policy that allows the scripts it carries */
  private html(): UiAnswer {
    const file = this.fileAt('/web.html') ?? this.fileAt('/index.html');
    if (!file) return null;
    const s = statSync(file);
    const stamp = `${file}:${s.mtimeMs}:${s.size}`;
    if (this.page?.stamp !== stamp) {
      const html = readFileSync(file, 'utf8');
      this.page = { stamp, html, headers: { ...appHeaders(html, this.origin), 'content-type': TYPES.html!, 'cache-control': 'no-cache' } };
    }
    return { status: 200, headers: this.page.headers, body: this.page.html };
  }

  /** `navigating`: the browser is opening it as a page */
  answer(pathname: string, navigating: boolean, ifNoneMatch?: string): UiAnswer {
    if (/^\/(?:web\.html|index\.html)?$/.test(pathname)) return this.html();
    const file = this.fileAt(pathname);
    // any other html in the build would come without the app's policy: it isn't one of the app's
    if (!file || extname(file) === '.html') return navigating && !extname(pathname) ? this.html() : null;
    const s = statSync(file);
    const etag = `"${s.size.toString(36)}-${Math.round(s.mtimeMs).toString(36)}"`;
    const headers: Headers = {
      'content-type': TYPES[extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': HASHED.test(pathname) ? 'private, max-age=31536000, immutable' : 'private, no-cache',
      // a worker goes by the policy its own file comes with
      'content-security-policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
      etag,
    };
    if (ifNoneMatch?.split(',').some((t) => t.trim().replace(/^W\//, '') === etag)) return { status: 304, headers };
    return { status: 200, headers: { ...headers, 'content-length': String(s.size) }, file };
  }
}
