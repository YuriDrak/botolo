/**
 * One request passed on to the gateway, streamed both ways. Nothing goes over by default: each route names the query it
 * keeps, only the headers below are copied (so no token, cookie, forwarded address or AppuBot's internal peer headers
 * from a browser), and of the gateway's answer only what a browser needs comes back.
 */
import { request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Headers } from './policy';

const ASKED = ['accept', 'range', 'content-type', 'content-length'] as const;
const ANSWERED = ['content-type', 'content-length', 'content-disposition', 'content-range', 'accept-ranges', 'cache-control'] as const;
/** an upload that sends nothing, or a gateway that says nothing, for this long is given up */
const SILENT_MS = 60_000;

export interface Pass {
  port: number;
  /** path and query, made here from checked parts */
  path: string;
  /** the owner's token, for the routes that want one; pages and sign-in returns check a key of their own */
  token?: string;
  /** what the browser is told about the answer, over the base headers */
  policy(answer: IncomingMessage): Headers;
  warn(why: string): void;
}

/** The answer's function drops the request (its session is over). */
export function pass(req: IncomingMessage, res: ServerResponse, o: Pass, refuse: (status: number, error: string) => void): () => void {
  const headers: Record<string, string> = { host: `127.0.0.1:${o.port}` };
  for (const h of ASKED) { const v = req.headers[h]; if (typeof v === 'string') headers[h] = v; }
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  const sends = req.method === 'POST';
  let answered = false;
  const fail = (why: string): void => {
    if (answered || res.destroyed) { res.destroy(); return; }
    answered = true;
    o.warn(why);
    refuse(502, 'The server isn’t ready. Try again.');
  };
  const up = request({ host: '127.0.0.1', port: o.port, method: req.method, path: o.path, headers, agent: false }, (answer) => {
    if (answered) { answer.resume(); return; }
    clearTimeout(quiet);
    const status = answer.statusCode ?? 502;
    // the gateway not taking the door's own token, or sending the browser elsewhere, is no answer for a browser
    if (status === 401 || (status >= 300 && status < 400)) { answer.resume(); fail(`the gateway answered ${status}`); return; }
    answered = true;
    for (const h of ANSWERED) { const v = answer.headers[h]; if (v !== undefined) res.setHeader(h, v); }
    for (const [k, v] of Object.entries(o.policy(answer))) res.setHeader(k, v);
    // refused before the whole upload came: the rest isn't read
    if (sends && !req.complete) res.setHeader('connection', 'close');
    res.writeHead(status);
    answer.on('error', () => res.destroy());
    answer.on('aborted', () => res.destroy());
    answer.pipe(res);
  });
  let quiet = setTimeout(() => up.destroy(new Error('no answer')), SILENT_MS);
  const heard = (): void => { clearTimeout(quiet); if (!answered) quiet = setTimeout(() => up.destroy(new Error('nothing came')), SILENT_MS); };
  up.on('error', (e) => { clearTimeout(quiet); fail(e.message); });
  res.on('close', () => { clearTimeout(quiet); up.destroy(); });
  if (sends) {
    req.on('data', heard);
    req.on('error', () => up.destroy());
    req.pipe(up);
  } else up.end();
  return () => { up.destroy(); req.destroy(); res.destroy(); };
}
