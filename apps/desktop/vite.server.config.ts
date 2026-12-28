// AppuBot without a screen (src/server): the core as a plain Node program, `node out/server/index.js`. Built like the
// desktop app's main (electron.vite.config.ts): our own packages bundled, everything else read from node_modules.
import { defineConfig, type Plugin } from 'vite';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { brand, brandPlugin } from './scripts/brand.mjs';

const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as { version: string; dependencies: Record<string, string> };
const ourPackages = Object.entries(pkg.dependencies).filter(([, v]) => v.startsWith('workspace:')).map(([name]) => name);

const besideServer = (): Plugin => ({
  name: 'appubot-server-parts',
  buildStart() {
    execFileSync(process.execPath, ['build.mjs'], { cwd: resolve('../../packages/mcp-bridge'), stdio: 'inherit' });
  },
  generateBundle() {
    // the bots' tools, beside the server that starts them
    this.emitFile({ type: 'asset', fileName: 'bridge.mjs', source: brand(readFileSync(resolve('../../packages/mcp-bridge/dist/bridge.mjs'), 'utf8')) });
    this.emitFile({ type: 'asset', fileName: 'ort-wasm-simd-threaded.wasm', source: readFileSync(resolve('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm')) });
  },
});

export default defineConfig({
  plugins: [brandPlugin(), besideServer()],
  publicDir: false,
  resolve: { alias: { '@main': resolve('src/main') } },
  define: { __APPUBOT_VERSION__: JSON.stringify(pkg.version) },
  ssr: { noExternal: [...ourPackages, '@modelcontextprotocol/sdk'] },
  build: {
    ssr: true,
    target: 'node22',
    outDir: resolve('out/server'),
    emptyOutDir: true,
    minify: false,
    rollupOptions: {
      input: { index: resolve('src/server/index.ts'), admin: resolve('src/server/admin.ts'), memoryWorker: resolve('src/main/memoryWorker.ts') },
      output: { format: 'cjs', entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js' },
    },
  },
});
