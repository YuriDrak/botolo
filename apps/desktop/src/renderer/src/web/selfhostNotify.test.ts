import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchNotices } from './selfhostNotify';

const shown: { title: string; body?: string; tag?: string; onclick?: () => void; close: () => void }[] = [];
let permission: string;
let page: { visibilityState: string; hasFocus: () => boolean };
const ask = vi.fn();
const focus = vi.fn();
const bringForward = vi.fn();

/** the page's gateway, and a way to have it hear something */
function gateway() {
  let hear: (event: never, payload: unknown, seq: number) => void = () => undefined;
  return { client: { onAny: (fn: typeof hear) => { hear = fn; return () => { hear = () => undefined; }; } }, say: (event: string, payload: unknown) => hear(event as never, payload, 1) };
}
const notice = { id: 'ntf_1', title: 'Ada finished', body: 'The report is ready', threadId: 'thr_1', level: 'success', ts: 1 };

beforeEach(() => {
  shown.length = 0;
  permission = 'granted';
  page = { visibilityState: 'hidden', hasFocus: () => false };
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', { focus, botoloDesktop: { show: bringForward } });
  vi.stubGlobal('Notification', class {
    static get permission() { return permission; }
    static requestPermission = ask;
    onclick?: () => void;
    close = () => undefined;
    body?: string;
    tag?: string;
    constructor(public title: string, o: { body?: string; tag?: string }) { Object.assign(this, o); shown.push(this); }
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe('notices on the page of the person’s own server', () => {
  it('shows one while nobody is looking, tagged as itself', () => {
    const g = gateway();
    watchNotices(g.client);
    g.say('notification', notice);
    page.visibilityState = 'visible';
    g.say('notification', { ...notice, id: 'ntf_2', body: '' });
    expect(shown).toMatchObject([{ title: 'Ada finished', body: 'The report is ready', tag: 'ntf_1' }, { title: 'Ada finished', tag: 'ntf_2' }]);
    expect(shown[1]!.body).toBeUndefined();
  });

  it('shows none in front of the person, and none for other events', () => {
    const g = gateway();
    watchNotices(g.client);
    g.say('thread.updated', notice);
    page.visibilityState = 'visible';
    page.hasFocus = () => true;
    g.say('notification', notice);
    expect(shown).toEqual([]);
  });

  it('never asks for permission, and stays quiet without it or without notifications at all', () => {
    const g = gateway();
    watchNotices(g.client);
    for (const p of ['default', 'denied']) { permission = p; g.say('notification', notice); }
    vi.stubGlobal('Notification', undefined);
    g.say('notification', notice);
    expect(shown).toEqual([]);
    expect(ask).not.toHaveBeenCalled();
  });

  it('a click brings the window forward and opens what it is about, in a browser too', () => {
    const open = vi.fn();
    const g = gateway();
    watchNotices(g.client, open);
    g.say('notification', notice);
    shown[0]!.onclick!();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(bringForward).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(notice);
    vi.stubGlobal('window', { focus });
    shown[0]!.onclick!();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('outlives a browser that takes them from a service worker only', () => {
    vi.stubGlobal('Notification', class { static permission = 'granted'; constructor() { throw new TypeError('Illegal constructor'); } });
    const g = gateway();
    watchNotices(g.client);
    expect(() => g.say('notification', notice)).not.toThrow();
  });
});
