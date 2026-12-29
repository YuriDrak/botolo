// The desktop app as Botolo: AppuBot's build (electron.vite.config.ts) with Botolo's name, icon, face and app ID put in
// as it compiles (scripts/brand.mjs, scripts/brandDesktop.mjs), into `out-botolo`, so `out` stays as it was.
// electron-builder.botolo.yml packages it as the app's `out`.
import { defineConfig, type UserConfig } from 'electron-vite';
import { resolve } from 'node:path';
import base from './electron.vite.config';
import { brandedBridge, brandedNotices, brandedStart, desktopBrand } from './scripts/brandDesktop.mjs';

const OUT = resolve('out-botolo');
const { main, preload, renderer } = base as Required<Pick<UserConfig, 'main' | 'preload' | 'renderer'>>;
/** for code that differs in Botolo's own desktop app */
const define = { 'import.meta.env.VITE_BOTOLO': JSON.stringify('1') };

export default defineConfig({
  main: { ...main, define, plugins: [...desktopBrand('main'), ...(main.plugins ?? []), brandedBridge(OUT)], build: { ...main.build, outDir: resolve(OUT, 'main') } },
  preload: { ...preload, define, plugins: [...desktopBrand('preload'), ...(preload.plugins ?? [])], build: { ...preload.build, outDir: resolve(OUT, 'preload') } },
  renderer: { ...renderer, define, plugins: [...desktopBrand('renderer'), ...(renderer.plugins ?? []), brandedStart(), brandedNotices(OUT)], build: { ...renderer.build, outDir: resolve(OUT, 'renderer') } },
});
