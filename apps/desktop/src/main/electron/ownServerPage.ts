/**
 * The app's own small pages about the person's server: its address, "opening", and why it doesn't open. Plain HTML with
 * no script and no preload: a button is a form sent to an address that doesn't exist (`.invalid`), which main stops and
 * reads (`will-navigate`, ownServerSetup.ts). So nothing here can be reached from the server's page, which is in a
 * webContents of its own. Electron-free, so it reads in tests.
 */
import { dark, light } from '@appubot/theme';
import { hostOf } from './ownServer';
import { ownText } from './ownServerText';
import type { OwnServerCheck } from '../../preload/api';

type Why = Extract<OwnServerCheck, { ok: false }>['why'];

export type LocalPage =
  /** `stops`: said where this computer's bots would stop; `back`: there is a page to go back to; `computer`: offer this computer */
  | { kind: 'address'; typed: string; why?: Why; busy?: boolean; stops?: boolean; back?: boolean; computer?: boolean }
  | { kind: 'opening'; origin: string }
  | { kind: 'sorry'; origin: string; why: Exclude<Why, 'address'> };

export type PageAction = { do: 'connect'; address: string } | { do: 'retry' | 'change' | 'back' | 'computer' };

const ACTIONS = 'https://own-server.invalid/';

/** What a button of these pages asks for; null for any other address. */
export function actionOf(url: string): PageAction | null {
  if (!url.startsWith(ACTIONS)) return null;
  const u = new URL(url);
  switch (u.pathname) {
    case '/connect': return { do: 'connect', address: u.searchParams.get('address') ?? '' };
    case '/retry': case '/change': case '/back': case '/computer': return { do: u.pathname.slice(1) as 'retry' };
    default: return null;
  }
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** What was typed, short enough to say back. */
function said(typed: string): string {
  const s = typed.trim();
  return s.length > 80 ? `${s.slice(0, 80)}…` : s;
}

const colours = (c: typeof light): string => `--bg:${c.bg};--fg:${c.fg};--fg2:${c.fg2};--muted:${c.muted};--line:${c.muted};--soft:${c.surface3}`;
const CSS = `:root{color-scheme:light dark;${colours(light)}}@media(prefers-color-scheme:dark){:root{${colours(dark)}}}
*{box-sizing:border-box}html,body{height:100%;margin:0}
body{display:flex;overflow:auto;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{width:100%;max-width:440px;margin:auto;padding:28px}
h1{font-size:22px;line-height:1.3;font-weight:600;margin:0 0 8px}p{margin:0 0 14px;color:var(--fg2)}.note{color:var(--muted);font-size:13px}
label{display:block;font-weight:500;margin:0 0 6px}
input{width:100%;height:42px;padding:0 12px;font:inherit;color:inherit;background:transparent;border:1px solid var(--line);border-radius:12px;margin:0 0 14px}
.row{display:flex;flex-wrap:wrap;gap:8px}form{margin:0}
button{height:40px;padding:0 16px;font:inherit;font-weight:500;color:var(--fg);background:var(--soft);border:0;border-radius:12px;cursor:pointer}
button.main{background:var(--fg);color:var(--bg)}button:disabled{opacity:.6;cursor:default}
input:focus-visible,button:focus-visible{outline:2px solid var(--fg);outline-offset:2px}`;

const button = (to: Exclude<PageAction['do'], 'connect'>, label: string, main = false): string =>
  `<form action="${ACTIONS}${to}"><button${main ? ' class="main" autofocus' : ''}>${esc(label)}</button></form>`;

function bodyOf(p: LocalPage): string {
  if (p.kind === 'opening') return `<p role="status">${esc(ownText('opening', { host: hostOf(p.origin) }))}</p>`;
  if (p.kind === 'sorry') {
    const title = p.why === 'certificate' ? 'sorryCertificate' : p.why === 'other' ? 'sorryOther' : 'sorry';
    return `<h1>${esc(ownText(title))}</h1><p>${esc(ownText(p.why, { host: hostOf(p.origin) }))}</p><p class="note">${esc(ownText('again'))}</p>
<div class="row">${button('retry', ownText('retry'), true)}${button('change', ownText('change'))}</div>`;
  }
  const off = p.busy ? ' disabled' : '';
  const note = p.busy ? ownText('looking', { host: said(p.typed) }) : p.why ? ownText(p.why, { host: said(p.typed) }) : '';
  return `<h1>${esc(ownText('title'))}</h1><p>${esc(ownText('body'))}</p>
<form action="${ACTIONS}connect"><label for="a">${esc(ownText('field'))}</label>
<input id="a" name="address" value="${esc(p.typed.slice(0, 2048))}" placeholder="${esc(ownText('hint'))}" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" autofocus${note ? ' aria-describedby="n"' : ''}${off}>
${note ? `<p id="n" role="${p.busy ? 'status' : 'alert'}">${esc(note)}</p>` : ''}${p.stops ? `<p class="note">${esc(ownText('stops'))}</p>` : ''}
<div class="row"><button class="main"${off}>${esc(ownText('connect'))}</button></div></form>
${p.busy || !(p.back || p.computer) ? '' : `<div class="row" style="margin-top:8px">${p.back ? button('back', ownText('back')) : ''}${p.computer ? button('computer', ownText('useComputer')) : ''}</div>`}`;
}

export function localPage(p: LocalPage, lang = 'en'): string {
  return `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action ${ACTIONS}; base-uri 'none'"><meta name="viewport" content="width=device-width"><title>${esc(ownText('title'))}</title><style>${CSS}</style></head><body><main>${bodyOf(p)}</main></body></html>`;
}

export const localPageUrl = (p: LocalPage, lang?: string): string => `data:text/html;charset=utf-8,${encodeURIComponent(localPage(p, lang))}`;
