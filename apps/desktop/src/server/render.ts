/**
 * What the desktop app draws in hidden Electron windows, drawn by the bots' Chromium instead: a document printed to a
 * PDF, and an SVG as a PNG or JPEG. One short-lived browser per picture, with an empty profile, no scripts and no
 * network (everything goes to a proxy that isn't there): the page is all inside the HTML.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { Cdp } from '../main/core/services/browser/cdp';
import { browserCandidates, ensureDownloaded, launchArgs, sandboxRefused } from '../main/core/services/browser/chromium';

const START_MS = 30_000;
const NO_NETWORK = ['--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>'];

interface Page { cdp: Cdp; session: string }

export interface Renderer {
  printPdf(html: string, o: { landscape: boolean }): Promise<Uint8Array>;
  svgToPng(svg: string, width: number, height: number): Promise<Uint8Array>;
  svgToJpeg(svg: string, size: number): Promise<Uint8Array>;
}

export function createRenderer(o: { dataDir: string; log: (msg: string) => void }): Renderer {
  let noSandbox = false;
  const binary = (): Promise<string> => {
    const found = browserCandidates()[0];
    return found ? Promise.resolve(found) : ensureDownloaded(join(o.dataDir, 'browsers', 'chromium'), { fetch, log: o.log });
  };

  async function start(bin: string, profile: string): Promise<{ proc: ChildProcess; cdp: Cdp }> {
    const args = launchArgs(profile, { platform: process.platform, container: process.getuid?.() === 0, noSandbox });
    const proc = spawn(bin, [...NO_NETWORK, ...args], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
    const cdp = Cdp.pipe(proc.stdio[3] as Writable, proc.stdio[4] as Readable);
    let out = '';
    proc.stderr!.setEncoding('utf8').on('data', (d: string) => { out = (out + d).slice(-20_000); });
    const failed = new Promise<never>((_, no) => { proc.once('error', no); });
    failed.catch(() => undefined);
    try {
      await Promise.race([cdp.send('Browser.getVersion', {}, undefined, START_MS), failed]);
      return { proc, cdp };
    } catch (e) {
      cdp.close();
      proc.kill('SIGKILL');
      if (!sandboxRefused(out) || noSandbox) throw e;
      noSandbox = true;
      o.log('documents: the browser sandbox is refused here; starting without it');
      return start(bin, profile);
    }
  }

  async function withPage<T>(fn: (p: Page) => Promise<T>): Promise<T> {
    const bin = await binary();
    const profile = await mkdtemp(join(tmpdir(), 'appubot-render-'));
    let running: { proc: ChildProcess; cdp: Cdp } | undefined;
    try {
      running = await start(bin, profile);
      const { cdp } = running;
      const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
      await cdp.send('Emulation.setScriptExecutionDisabled', { value: true }, sessionId);
      await cdp.send('Page.enable', {}, sessionId);
      return await fn({ cdp, session: sessionId });
    } finally {
      if (running) {
        const { proc, cdp } = running;
        const gone = proc.exitCode !== null || proc.signalCode !== null ? Promise.resolve() : new Promise<void>((r) => { proc.once('exit', () => r()); });
        cdp.close();
        proc.kill('SIGKILL');
        await gone;
      }
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }

  /** puts `html` in the page and waits until its pictures and fonts are in */
  async function show({ cdp, session }: Page, html: string): Promise<void> {
    const { frameTree } = await cdp.send<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree', {}, session);
    const loaded = new Promise<void>((r) => { const off = cdp.on('Page.loadEventFired', (_p, s) => { if (s === session) { off(); r(); } }); });
    await cdp.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html }, session);
    await Promise.race([loaded, new Promise((r) => setTimeout(r, 5000))]);
  }

  const picture = (svg: string, width: number, height: number, scale: number, format: 'png' | 'jpeg') => withPage(async (p) => {
    await p.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false }, p.session);
    await show(p, `<!doctype html><html><body style="margin:0;overflow:hidden;background:#fff"><img style="display:block;width:${width}px;height:${height}px" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></body></html>`);
    const { data } = await p.cdp.send<{ data: string }>('Page.captureScreenshot', { format, ...(format === 'jpeg' ? { quality: 92 } : {}) }, p.session);
    return Buffer.from(data, 'base64');
  });

  return {
    printPdf: (html, { landscape }) => withPage(async (p) => {
      await show(p, html);
      const { data } = await p.cdp.send<{ data: string }>('Page.printToPDF', {
        landscape, printBackground: true, preferCSSPageSize: true, paperWidth: 8.27, paperHeight: 11.69,
        generateDocumentOutline: true, generateTaggedPDF: true, displayHeaderFooter: true, headerTemplate: '<span></span>',
        footerTemplate: '<div style="width:100%;text-align:center;font:8px system-ui,sans-serif;color:#9a9a9a"><span class="pageNumber"></span></div>',
      }, p.session);
      return Buffer.from(data, 'base64');
    }),
    // drawn at twice the size, so it stays sharp in the document
    svgToPng: (svg, width, height) => picture(svg, width, height, 2, 'png'),
    svgToJpeg: (svg, size) => picture(svg, size, size, 1, 'jpeg'),
  };
}
