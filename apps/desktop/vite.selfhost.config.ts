// The page of the person's own server (self-hosting): the desktop window's renderer in a browser, as the web build is, but
// talking to the gateway of the server that serves it (lib/gateway.ts, web/selfhostNative.ts). The server's web door
// serves `out/selfhost` at `/`, holds the sign-in, and passes /ws, /api/files, /files, /pages and /dashboard-pages on to
// the gateway. Nothing on the page comes from anywhere else. `npx vite --config vite.selfhost.config.ts` serves it at
// http://127.0.0.1:5198 over a door at localhost:7891 (APPUBOT_DOOR for another), or on the dev mock with VITE_APPUBOT_MOCK=1.
import { defineConfig, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pureProtocol } from './scripts/pureProtocol.mjs';
import { mockPages } from './scripts/mockPages.mjs';
import { RECOVER, webRecover } from './scripts/webRecover.mjs';
import { webPreload } from './scripts/webPreload.mjs';
import { brandPage, brandPlugin } from './scripts/brand.mjs';

const DOOR = (process.env.APPUBOT_DOOR ?? 'http://localhost:7891').replace(/\/+$/, '');
const mock = process.env.VITE_APPUBOT_MOCK === '1';
const ASSETS = 'web/assets';

const version = (JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { version: string }).version;

/** the web build's page as this one's: the bundled icon in place of appu.bot's, this build's start, served as index.html */
const selfhostPage = (): Plugin => ({
  name: 'appubot-selfhost-page',
  enforce: 'post',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (req.url && /^\/(\?.*)?$/.test(req.url)) req.url = `/web.html${req.url.slice(1)}`;
      next();
    });
  },
  transformIndexHtml: {
    order: 'pre',
    handler(html) {
      const page = html
        .replace('<link rel="icon" type="image/svg+xml" href="/app/favicon.svg" />', '<link rel="icon" type="image/png" href="./src/assets/app-icon.png" />\n  <link rel="manifest" href="/manifest.webmanifest" />')
        .replace('/src/web/entry.ts', '/src/web/selfhostEntry.ts');
      if (page.includes('/app/') || !page.includes('selfhostEntry')) throw new Error('web.html changed: the self-hosted page can’t be made from it');
      return brandPage(page);
    },
  },
  generateBundle(_o, bundle) {
    const page = bundle['web.html'];
    if (page) page.fileName = 'index.html';
    // the script that brings a page back knows its files by where appu.bot serves them
    const recover = bundle[`${ASSETS}/${RECOVER}`];
    if (recover?.type !== 'asset') throw new Error(`no ${RECOVER} in the build`);
    const source = String(recover.source);
    if (!source.includes(`'/app/${ASSETS}/'`)) throw new Error(`${RECOVER} changed: its files' address isn't where this build looks`);
    recover.source = source.replace(`'/app/${ASSETS}/'`, `'/${ASSETS}/'`);
  },
});

/** the dev server is the door's own page to it: Origin rewritten, as the door takes only its own */
const toDoor: ProxyOptions = {
  target: DOOR,
  changeOrigin: true,
  ws: true,
  configure: (proxy) => {
    proxy.on('proxyReq', (req) => { if (req.getHeader('origin')) req.setHeader('origin', DOOR); });
    proxy.on('proxyReqWs', (req) => { req.setHeader('origin', DOOR); });
  },
};

export default defineConfig({
  root: resolve('src/renderer'),
  base: '/',
  plugins: [brandPlugin({ page: true }), react(), tailwindcss(), pureProtocol(), mockPages(mock), webRecover(), webPreload(['src/renderer/src/main.tsx']), selfhostPage()],
  resolve: { alias: { '@': resolve('src/renderer/src') } },
  define: {
    'import.meta.env.VITE_APPUBOT_WEB': JSON.stringify('1'),
    'import.meta.env.VITE_APPUBOT_SELFHOST': JSON.stringify('1'),
    'import.meta.env.VITE_APPUBOT_VERSION': JSON.stringify(process.env.APPUBOT_VERSION ?? version),
  },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.APPUBOT_WEB_PORT ?? 5198),
    strictPort: true,
    proxy: mock ? {} : Object.fromEntries(['/ws', '/api/files', '/files', '/pages', '/dashboard-pages', '/door', '/login', '/setup', '/bots', '/skills', '/directory'].map((p) => [p, toDoor])),
  },
  build: {
    outDir: resolve('out/selfhost'),
    emptyOutDir: true,
    assetsDir: ASSETS,
    sourcemap: false,
    minify: true,
    rollupOptions: { input: { web: resolve('src/renderer/web.html') } },
  },
});
