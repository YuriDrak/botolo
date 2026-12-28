/**
 * The door's own pages, the only ones a signed-out browser gets: sign in, first setup, and the stop an app's sign-in
 * makes on its way back. Plain on purpose (the system's font and colours, no logo). Script and style are files of their
 * own, so their policy (`DOOR_CSP`) allows nothing inline.
 */

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const page = (name: string, title: string, script: string, body: string): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(title)} · ${esc(name)}</title>
<link rel="stylesheet" href="/door/assets/door.css">
<script src="/door/assets/${script}" defer></script>
</head>
<body>
<main>
<p class="name">${esc(name)}</p>
${body}
<noscript><p class="error">This page needs JavaScript.</p></noscript>
</main>
</body>
</html>`;

// a user name for password managers, which save a password under one
const USER = '<input class="away" type="text" name="username" autocomplete="username" value="owner" tabindex="-1" aria-hidden="true" readonly>';
const CODE = 'type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required aria-describedby="error"';

export const loginPage = (name: string): string => page(name, 'Sign in', 'login.js', `<h1>Sign in</h1>
<form id="login" method="post" action="/door/login">
${USER}
<label for="password">Password</label>
<input id="password" type="password" autocomplete="current-password" maxlength="256" required autofocus aria-describedby="error">
<label for="code">Code from your authenticator app</label>
<input id="code" ${CODE}>
<p id="error" class="error" role="alert"></p>
<button type="submit">Sign in</button>
</form>`);

export const setupPage = (name: string): string => page(name, 'Set up', 'setup.js', `<h1>Set up your sign-in</h1>
<form id="begin" method="post" action="/door/setup/begin">
<p>The server's terminal shows a one-time setup token. It works for 30 minutes.</p>
<label for="token">Setup token</label>
<input id="token" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="128" required autofocus aria-describedby="begin-error">
<p id="begin-error" class="error" role="alert"></p>
<button type="submit">Continue</button>
</form>
<form id="finish" method="post" action="/door/setup/finish" hidden>
<p>Scan this with an authenticator app. You'll need a code from it each time you sign in.</p>
<img id="qr" alt="QR code for your authenticator app" width="208" height="208">
<p><a id="otpauth" href="#">Open in an authenticator app on this device</a></p>
<p>Or type this key: <code id="secret"></code></p>
${USER}
<label for="password">New password (at least 12 characters)</label>
<input id="password" type="password" autocomplete="new-password" minlength="12" maxlength="256" required aria-describedby="error">
<label for="again">The same password again</label>
<input id="again" type="password" autocomplete="new-password" maxlength="256" required aria-describedby="error">
<label for="code">Code from the app</label>
<input id="code" ${CODE}>
<p id="error" class="error" role="alert"></p>
<button type="submit">Finish and sign in</button>
</form>`);

/**
 * A provider sends the browser back to `/apps/signed-in` from its own site, and a SameSite=Strict cookie stays home on
 * such a visit. This page (which holds nothing) goes to the same address again: that visit starts here, so the cookie comes.
 */
export const returnPage = (name: string): string => page(name, 'Finishing sign-in', 'return.js', '<h1>Finishing sign-in…</h1>\n<p><a id="go" href="/">Continue</a></p>');

const SHARED = `'use strict';
const $ = (id) => document.getElementById(id);
// an address of this server, never another site's: whole, since a path alone may start with // once it is resolved
const next = () => {
  const to = new URLSearchParams(location.search).get('next') || '/';
  try { const u = new URL(to, location.origin); if (to[0] === '/' && u.origin === location.origin) return u.href; } catch { /* the start page */ }
  return '/';
};
async function post(path, body) {
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
    const out = await r.json().catch(() => ({}));
    return r.ok ? { ok: true, out } : { ok: false, error: out.error || 'Something went wrong. Try again.' };
  } catch { return { ok: false, error: 'The server can\\u2019t be reached. Try again.' }; }
}
function onSubmit(form, error, run) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = form.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    error.textContent = '';
    const problem = await run();
    if (problem) { error.textContent = problem; button.disabled = false; }
  });
}
const state = () => fetch('/door/state', { credentials: 'same-origin' }).then((r) => r.json()).catch(() => null);
`;

const LOGIN_JS = `${SHARED}
// a link from another site arrives without the cookie: signed in all the same
state().then((s) => { if (s && s.signedIn) location.replace(next()); else if (s && !s.setup) location.replace('/setup'); });
onSubmit($('login'), $('error'), async () => {
  const r = await post('/door/login', { password: $('password').value, code: $('code').value.replace(/\\s/g, '') });
  if (r.ok) { location.replace(next()); return ''; }
  $('code').value = '';
  $('code').focus();
  return r.error;
});
`;

const SETUP_JS = `${SHARED}
state().then((s) => { if (s && s.setup) location.replace(s.signedIn ? '/' : '/login'); });
// the terminal's link carries the token after the #, which a browser never sends
const fromLink = () => { if (location.hash.length > 1) { $('token').value = location.hash.slice(1); history.replaceState(null, '', '/setup'); } };
fromLink();
addEventListener('hashchange', fromLink);
let token = '';
onSubmit($('begin'), $('begin-error'), async () => {
  token = $('token').value.trim();
  const r = await post('/door/setup/begin', { token });
  if (!r.ok) return r.error;
  $('qr').src = 'data:image/svg+xml,' + encodeURIComponent(r.out.qrSvg);
  $('otpauth').href = r.out.otpauthUrl;
  $('secret').textContent = r.out.secret.replace(/(.{4})(?=.)/g, '$1 ');
  $('begin').hidden = true;
  $('finish').hidden = false;
  $('password').focus();
  return '';
});
onSubmit($('finish'), $('error'), async () => {
  if ($('password').value !== $('again').value) return 'The two passwords aren\\u2019t the same.';
  const r = await post('/door/setup/finish', { token, password: $('password').value, code: $('code').value.replace(/\\s/g, '') });
  if (r.ok) { location.replace('/'); return ''; }
  $('code').value = '';
  return r.error;
});
`;

const RETURN_JS = `'use strict';
const from = new URLSearchParams(location.search);
const to = new URLSearchParams({ door: '1' });
for (const k of ['code', 'state', 'error']) if (from.has(k)) to.set(k, from.get(k));
const url = location.pathname + '?' + to;
document.getElementById('go').href = url;
location.replace(url);
`;

const CSS = `:root { color-scheme: light dark; --bg: #f6f6f6; --card: #fff; --fg: #1b1b1b; --muted: #5c5c5c; --line: #8a8a8a; --error: #b3261e; }
@media (prefers-color-scheme: dark) { :root { --bg: #141414; --card: #1f1f1f; --fg: #f2f2f2; --muted: #b0b0b0; --line: #7d7d7d; --error: #ffb4ab; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center; padding: 16px; background: var(--bg); color: var(--fg); font: 16px/1.5 system-ui, sans-serif; }
main { width: 100%; max-width: 380px; padding: 24px; border-radius: 12px; background: var(--card); }
[hidden] { display: none !important; }
.name { margin: 0; color: var(--muted); font-size: 14px; overflow-wrap: anywhere; }
h1 { margin: 0 0 16px; font-size: 22px; font-weight: 600; line-height: 1.3; }
label { display: block; margin: 16px 0 4px; font-size: 14px; }
input { width: 100%; padding: 10px 12px; border: 1px solid var(--line); border-radius: 8px; background: transparent; color: inherit; font: inherit; }
button { width: 100%; margin-top: 8px; padding: 11px; border: 0; border-radius: 8px; background: var(--fg); color: var(--card); font: inherit; font-weight: 600; cursor: pointer; }
button:disabled { opacity: .6; cursor: default; }
input:focus-visible, button:focus-visible, a:focus-visible { outline: 2px solid var(--fg); outline-offset: 2px; }
a { color: inherit; }
code { overflow-wrap: anywhere; font: 15px ui-monospace, monospace; }
#qr { display: block; margin: 0 auto; border-radius: 8px; background: #fff; }
.error { min-height: 24px; margin: 8px 0 0; color: var(--error); font-size: 14px; }
.away { position: absolute; width: 1px; height: 1px; padding: 0; border: 0; opacity: 0; pointer-events: none; }
`;

const JS = 'text/javascript; charset=utf-8';
export const DOOR_ASSETS: Record<string, { type: string; body: string }> = {
  '/door/assets/door.css': { type: 'text/css; charset=utf-8', body: CSS },
  '/door/assets/login.js': { type: JS, body: LOGIN_JS },
  '/door/assets/setup.js': { type: JS, body: SETUP_JS },
  '/door/assets/return.js': { type: JS, body: RETURN_JS },
};
