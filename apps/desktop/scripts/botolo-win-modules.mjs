// The Windows builds of the native packages, which pnpm doesn't install on Linux, for a Windows package made here
// (electron-builder.botolo.yml `win.files`): fetched from the npm registry into .botolo-win/node_modules at the lockfile's
// versions, each checked against the lockfile's own hash. node_modules and the lockfile stay as they are.
//   node scripts/botolo-win-modules.mjs          fetches what isn't there yet
//   node scripts/botolo-win-modules.mjs --list   only says what it would fetch
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DESKTOP = resolve(import.meta.dirname, '..');
const HOME = join(DESKTOP, '.botolo-win');
/** documents' data files, computer use (and what its driver is called through), speech on this computer */
const PACKAGES = ['@duckdb/node-bindings-win32-x64', '@trycua/cua-driver-win32-x64-msvc', '@ubjs/node-win32-x64-msvc', 'sherpa-onnx-win-x64'];

export function winModules() {
  const lock = readFileSync(resolve(DESKTOP, '../../pnpm-lock.yaml'), 'utf8');
  return PACKAGES.map((name) => {
    const m = new RegExp(`^  '?${name.replace(/[/.]/g, '\\$&')}@([^'\\s(:]+)'?:\\n    resolution: \\{integrity: (sha512-[^},]+)`, 'm').exec(lock);
    if (!m) throw new Error(`${name} isn't in pnpm-lock.yaml any more`);
    const dir = join(HOME, 'node_modules', name);
    let have = false;
    try { have = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version === m[1]; } catch { /* not there */ }
    return { name, version: m[1], integrity: m[2], dir, have, url: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${m[1]}.tgz` };
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  for (const p of winModules()) {
    if (process.argv.includes('--list')) { console.log(`${p.have ? 'here   ' : 'missing'} ${p.url}`); continue; }
    if (p.have) continue;
    console.log(`fetching ${p.url}`);
    const res = await fetch(p.url);
    if (!res.ok) throw new Error(`${p.url}: HTTP ${res.status}`);
    const body = Buffer.from(await res.arrayBuffer());
    if (`sha512-${createHash('sha512').update(body).digest('base64')}` !== p.integrity) throw new Error(`${p.name}: not the file the lockfile names`);
    const work = join(HOME, 'work');
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    writeFileSync(join(work, 'package.tgz'), body);
    execFileSync('tar', ['-xzf', join(work, 'package.tgz'), '-C', work, '--no-same-owner']);
    if (!existsSync(join(work, 'package', 'package.json'))) throw new Error(`${p.name}: no package in its archive`);
    rmSync(p.dir, { recursive: true, force: true });
    mkdirSync(resolve(p.dir, '..'), { recursive: true });
    renameSync(join(work, 'package'), p.dir);
    rmSync(work, { recursive: true, force: true });
  }
}
