/**
 * What browsers are told about each thing the door serves. The app runs with the login's session, so nothing a bot made
 * may run as the app: a bot's file or page is on the same origin. Pages keep the gateway's own policy (which sandboxes
 * them into an origin of their own); files that could run anything are sandboxed here, and none is ever served as a
 * script or style, which the app's `script-src 'self'` would otherwise accept from /files.
 */
import { createHash } from 'node:crypto';

export type Headers = Record<string, string>;

/** on every answer; what is served may add to it */
export function baseHeaders(https: boolean): Headers {
  return {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-resource-policy': 'same-origin',
    // popups for an app's sign-in keep working; pages that open this one get no handle on it
    'cross-origin-opener-policy': 'same-origin-allow-popups',
    'permissions-policy': 'camera=(), geolocation=(), microphone=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), midi=(), display-capture=()',
    'x-robots-tag': 'noindex, nofollow',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
    'cache-control': 'no-store',
    ...(https ? { 'strict-transport-security': 'max-age=31536000' } : {}),
  };
}

/** the login and setup pages: their own script and style files, nothing inline */
export const DOOR_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/**
 * The app, as the desktop window's own policy (renderer/index.html) with this address for the gateway's. The page's
 * inline scripts are allowed by their hash, taken from the html that is served. No `object-src`: the browser's PDF
 * reader needs what `default-src` gives it, as in the desktop window.
 */
export function appHeaders(html: string, origin: string): Headers {
  const hashes = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter((m) => m[2] && !/\ssrc\s*=/i.test(m[1]!))
    .map((m) => ` 'sha256-${createHash('sha256').update(m[2]!.replace(/\r\n?/g, '\n')).digest('base64')}'`);
  const socket = origin.replace(/^http/, 'ws');
  return {
    'content-security-policy': [
      "default-src 'self'",
      `script-src 'self' 'wasm-unsafe-eval'${[...new Set(hashes)].join('')}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https://logos.composio.dev https://*.composio.dev https://cdn.jsdelivr.net https://*.googleusercontent.com",
      `connect-src 'self' ${socket}`,
      "font-src 'self' data:",
      `frame-src blob: ${origin}/pages/ ${origin}/dashboard-pages/`,
      "media-src 'self' blob:",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; '),
    'permissions-policy': 'camera=(), geolocation=(), microphone=(self), payment=(), usb=(), serial=(), hid=(), bluetooth=(), midi=(), display-capture=()',
  };
}

/** a page a bot drew: the gateway's policy as it came, and only the app may frame it. One that came without a sandbox isn't trusted. */
export function pageHeaders(gatewayCsp: string | undefined): Headers {
  const csp = gatewayCsp && /(?:^|;)\s*sandbox(?:\s+allow-scripts)?\s*(?:;|$)/i.test(gatewayCsp) && !gatewayCsp.includes(',')
    ? gatewayCsp
    : "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";
  // a second policy beside the first: a browser holds the page to both
  return { 'content-security-policy': `${csp}, frame-ancestors 'self'`, 'content-type': 'text/html; charset=utf-8' };
}

/** where an app's sign-in lands: a few words, styled inline */
export const RETURN_CSP = "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; sandbox";

/** what a file of a bot's may never be fetched as */
export const RUNNING_DESTS = new Set(['script', 'style', 'worker', 'sharedworker', 'serviceworker', 'audioworklet', 'paintworklet', 'xslt', 'manifest', 'object', 'embed', 'json', 'webidentity', 'speculationrules']);

const TYPE = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+(?:\s*;\s*[a-z0-9-]+=(?:[a-z0-9_.+-]+|"[a-z0-9 _.+-]*"))*$/i;

/** a file's headers from the type it was stored with, which whoever made the file chose */
export function fileHeaders(type: string | undefined): Headers {
  const given = type && TYPE.test(type) ? type : 'application/octet-stream';
  const kind = given.split(';')[0]!.trim().toLowerCase();
  // pictures, sound and video can't run anything (svg can); sandboxed, a video opened in its own tab couldn't load itself
  if (/^(?:image|audio|video)\//.test(kind) && !/svg|xml|html/.test(kind)) {
    return { 'content-type': given, 'content-security-policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'" };
  }
  const safe = /script|css/.test(kind) ? 'text/plain; charset=utf-8' : /^(?:multipart|message)\//.test(kind) || kind === 'application/wasm' ? 'application/octet-stream' : given;
  return { 'content-type': safe, 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox" };
}
