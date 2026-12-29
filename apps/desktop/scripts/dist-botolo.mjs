// Botolo's desktop packages, into release-botolo: builds the app, checks it, packages it.
//   node scripts/dist-botolo.mjs linux|win [--no-build] [electron-builder's own options, such as --dir]
// electron-builder downloads Electron and its own tools the first time (~/.cache/electron, ~/.cache/electron-builder),
// and a Windows package needs `wine` and the packages of scripts/botolo-win-modules.mjs.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { winModules } from './botolo-win-modules.mjs';

const DESKTOP = resolve(import.meta.dirname, '..');
const [os, ...rest] = process.argv.slice(2);
if (os !== 'linux' && os !== 'win') { console.error('usage: node scripts/dist-botolo.mjs linux|win [--no-build] [electron-builder options]'); process.exit(2); }

function run(file, args) {
  const r = spawnSync(file, args, { cwd: DESKTOP, stdio: 'inherit' });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);
}

if (os === 'win') {
  const missing = winModules().filter((p) => !p.have);
  if (missing.length) { console.error(`Not here yet (node scripts/botolo-win-modules.mjs fetches them):\n${missing.map((p) => `  ${p.url}`).join('\n')}`); process.exit(1); }
}
// 2027.01.05 isn't a version to npm's rules, 2027.1.5 is
const version = readFileSync(resolve(DESKTOP, '../../deploy/selfhost/VERSION'), 'utf8').trim().split('.').map((n) => String(Number(n))).join('.');
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`deploy/selfhost/VERSION isn't a version: ${version}`);

if (!rest.includes('--no-build')) run('pnpm', ['run', 'build:botolo']);
run('pnpm', ['exec', 'electron-builder', `--${os}`, '--x64', '--config', 'electron-builder.botolo.yml', '--publish', 'never',
  `-c.extraMetadata.version=${version}`, ...rest.filter((a) => a !== '--no-build')]);
