import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: { relaunch: vi.fn() } }));
const { WAIT_AND_OPEN } = await import('./relaunch');

const dir = mkdtempSync(join(tmpdir(), 'relaunch-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const shells = ['/bin/sh', '/bin/bash'].filter((s) => existsSync(s));
describe.skipIf(process.platform !== 'linux').each(shells)('an AppImage opened again by %s', (shell) => {
  it('waits for this run to end, and passes the arguments on as they are', async () => {
    const run = spawn('sleep', ['0.7']);
    const out = join(dir, shell.replaceAll('/', '_'));
    const waiter = spawn(shell, ['-c', WAIT_AND_OPEN, 'sh', String(run.pid), '/bin/sh', '-c', 'printf "%s|" "$@" > "$0"', out, 'a b', '--x=$HOME']);
    await new Promise((r) => setTimeout(r, 300));
    expect(existsSync(out)).toBe(false);
    await new Promise((r) => waiter.once('exit', r));
    expect(readFileSync(out, 'utf8')).toBe('a b|--x=$HOME|');
  });
  it('opens at once when it has ended already', () => {
    const gone = spawnSync('true').pid;
    expect(spawnSync(shell, ['-c', WAIT_AND_OPEN, 'sh', String(gone), 'echo', 'hi']).stdout.toString()).toBe('hi\n');
  });
  it('holds nothing this run had open', () => {
    const r = spawnSync(shell, ['-c', WAIT_AND_OPEN, 'sh', '999999999', '/bin/ls', '/proc/self/fd'], { stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'] });
    // (3: the folder `ls` itself reads)
    expect(r.stdout.toString().trim().split('\n')).toEqual(['0', '1', '2', '3']);
  });
});
