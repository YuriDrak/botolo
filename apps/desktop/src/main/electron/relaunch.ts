/**
 * Starting the app again once this run has ended. Electron's own way (`app.relaunch`) waits in a process of the app's
 * own executable, which for an AppImage is in a mount that goes as this run ends: the waiting process dies with it
 * (SIGBUS) and nothing comes back. There the system's shell waits instead, and opens the AppImage file itself.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { app } from 'electron';

/**
 * `$1`: the run to wait for (a minute at most), then the AppImage and its arguments. What this run left open to its
 * children is closed first: the AppImage's mount stays for as long as anyone holds its pipe, and a port would stay
 * taken. (A plain `sh` can name only the first ten.)
 */
export const WAIT_AND_OPEN = `for f in /proc/$$/fd/*; do f=\${f##*/}; [ "$f" -gt 2 ] && { [ -n "$BASH_VERSION" ] || [ "$f" -lt 10 ]; } && eval "exec $f>&-"; done 2>/dev/null
pid=$1; shift; n=0; while kill -0 "$pid" 2>/dev/null; do n=$((n+1)); [ "$n" -gt 300 ] && exit 1; sleep 0.2; done; exec "$@"`;

/** The app is started again after it quits; the caller quits it. */
export function relaunchApp(args: string[] = process.argv.slice(1)): void {
  const image = process.platform === 'linux' ? process.env.APPIMAGE : undefined;
  if (!image) { app.relaunch({ args }); return; }
  spawn(existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh', ['-c', WAIT_AND_OPEN, 'sh', String(process.pid), image, ...args], { detached: true, stdio: 'ignore', cwd: '/' })
    .on('error', () => undefined).unref();
}
