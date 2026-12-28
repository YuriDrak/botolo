// Packs the self-hosted server ready to run: `node scripts/release-server.mjs OUT_DIR`, after `build:server` and
// `build:selfhost` in apps/desktop. One folder with the built server, its page, the npm packages it loads (this
// computer's platform only) and the installer, which then builds nothing on the server.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { isBuiltin } from 'node:module';

const root = resolve(import.meta.dirname, '..');
const app = join(root, 'apps/desktop');
const out = resolve(process.argv[2] ?? 'release');
// Botolo's own; the app's package.json keeps the version of AppuBot it is built from
const version = readFileSync(join(app, '../../deploy/selfhost/VERSION'), 'utf8').trim();
const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
if (process.platform !== 'linux' || !arch) throw new Error('A server package is made on Linux, amd64 or arm64.');
const name = `botolo-server-${version}-linux-${arch}`;
const dir = join(out, name);
rmSync(dir, { recursive: true, force: true });
mkdirSync(join(dir, 'apps/desktop'), { recursive: true });

const server = join(app, 'out/server');
const files = readdirSync(server, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(server, f), 'utf8'));
const loads = new Set();
for (const code of files) for (const m of code.matchAll(/\b(?:require|import)\(["']([^"'./][^"']*)["']\)/g)) {
  const pkg = m[1].split('/').slice(0, m[1].startsWith('@') ? 2 : 1).join('/');
  if (!isBuiltin(m[1]) && !m[1].startsWith('node:')) loads.add(pkg);
}
// agent-runtime finds these by name; the agent each one drives is the person's own
for (const p of ['@agentclientprotocol/claude-agent-acp', '@agentclientprotocol/codex-acp']) loads.add(p);
// a screen's only: the server never loads it
loads.delete('@trycua/cua-driver');
// named only inside code that ajv writes out as text
for (const p of ['ajv', 'ajv-formats']) loads.delete(p);
/** the agents' own programs: bots run the ones the person installs (electron-builder.yml leaves them out too) */
const THEIRS = /^@anthropic-ai\/claude-agent-sdk-|^@openai\/codex/;

/** where node would find `pkg` from `from`, as a real folder */
const find = (pkg, from) => {
  for (let d = from; ; d = dirname(d)) {
    const at = join(d, 'node_modules', pkg);
    if (existsSync(join(at, 'package.json'))) return realpathSync(at);
    if (d === dirname(d)) return null;
  }
};
// npm's own way: a package at the top, or inside the one that needs another version of it
const top = join(dir, 'node_modules');
const placed = new Map();
const missing = [];
function place(pkg, from, into, optional) {
  if (THEIRS.test(pkg)) return;
  const src = find(pkg, from);
  if (!src) { if (!optional) missing.push(`${pkg} (for ${from})`); return; }
  const at = placed.get(join(top, pkg));
  if (at === src) return;
  const dest = join(at ? join(into, 'node_modules') : top, pkg);
  if (placed.get(dest) === src) return;
  placed.set(dest, src);
  cpSync(src, dest, { recursive: true, dereference: true, filter: (f) => !f.slice(src.length).split('/').includes('node_modules') && !/\.(?:map|md|markdown|ts|cts|mts)$/i.test(f) || /licen[cs]e|notice/i.test(f) });
  const p = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8'));
  const soft = { ...p.optionalDependencies, ...Object.fromEntries(Object.entries(p.peerDependencies ?? {}).filter(([k]) => p.peerDependenciesMeta?.[k]?.optional)) };
  for (const d of Object.keys({ ...p.dependencies, ...p.peerDependencies, ...p.optionalDependencies })) place(d, src, dest, d in soft || d in (p.peerDependencies ?? {}));
}
for (const pkg of [...loads].sort()) place(pkg, app, dir, false);
if (missing.length) throw new Error(`Not found: ${missing.join(', ')}`);
// the web build of the runtime comes in every flavour; the server reads its wasm from beside itself
const ort = join(top, 'onnxruntime-web/dist');
if (existsSync(ort)) for (const f of readdirSync(ort)) if (!/^ort\.wasm\.|^ort\.node|^ort-wasm-simd-threaded\.mjs$/.test(f)) rmSync(join(ort, f));

for (const f of ['out/server', 'out/selfhost', 'package.json']) cpSync(join(app, f), join(dir, 'apps/desktop', f), { recursive: true });
for (const f of ['deploy', 'docs/self-hosting.md', 'LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md', 'TRADEMARKS.md', 'CHANGES.md', 'package.json']) cpSync(join(root, f), join(dir, f), { recursive: true });
let commit = 'unknown';
try { commit = execFileSync('git', ['-C', root, 'describe', '--always', '--dirty', '--abbrev=40', '--exclude=*'], { encoding: 'utf8' }).trim(); } catch { /* no git */ }
writeFileSync(join(dir, 'PREBUILT'), `${arch}\n${commit}\n`);

const tar = `${name}.tar.gz`;
execFileSync('tar', ['-C', out, '--owner=0', '--group=0', '--sort=name', '-czf', join(out, tar), name]);
const sum = createHash('sha256').update(readFileSync(join(out, tar))).digest('hex');
writeFileSync(join(out, `${tar}.sha256`), `${sum}  ${tar}\n`);
console.log(`${tar}: ${(statSync(join(out, tar)).size / 1048576).toFixed(1)} MB, ${placed.size} packages`);
