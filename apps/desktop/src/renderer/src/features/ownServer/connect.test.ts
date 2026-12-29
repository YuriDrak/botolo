import { describe, expect, it, vi } from 'vitest';
import type { OwnServerCheck } from '../../../../preload/api';
import { connectOwnServer, type ServerForm } from './connect';

const found: OwnServerCheck = { ok: true, origin: 'https://bot.example.com', name: 'Attic' };

function form(check: () => Promise<OwnServerCheck>, use: () => Promise<OwnServerCheck> = async () => found) {
  const shown: ServerForm[] = [];
  const bridge = { check: vi.fn(check), use: vi.fn(use) };
  return { shown, bridge, go: (address: string, live?: () => boolean) => connectOwnServer(bridge, address, (s) => shown.push(s), live) };
}

describe('connecting to the person’s own server', () => {
  it('checks the address, says what it opens, then goes over to it', async () => {
    const f = form(async () => found);
    expect(await f.go('  bot.example.com ')).toBe(true);
    expect(f.shown).toEqual([{ kind: 'checking' }, { kind: 'opening', name: 'Attic' }]);
    expect(f.bridge.check).toHaveBeenCalledWith('bot.example.com');
    expect(f.bridge.use).toHaveBeenCalledWith('bot.example.com');
  });

  it('names a server that gave no name by its address', async () => {
    const f = form(async () => ({ ...found, name: '' }));
    await f.go('bot.example.com');
    expect(f.shown.at(-1)).toEqual({ kind: 'opening', name: 'bot.example.com' });
  });

  it('asks nothing for an empty address', async () => {
    const f = form(async () => found);
    expect(await f.go('   ')).toBe(false);
    expect(f.shown).toEqual([{ kind: 'failed', why: 'address' }]);
    expect(f.bridge.check).not.toHaveBeenCalled();
  });

  it.each(['address', 'unreachable', 'certificate', 'other'] as const)('says why it can’t (%s), and stays', async (why) => {
    const f = form(async () => ({ ok: false, why }));
    expect(await f.go('bot.example.com')).toBe(false);
    expect(f.shown).toEqual([{ kind: 'checking' }, { kind: 'failed', why }]);
    expect(f.bridge.use).not.toHaveBeenCalled();
  });

  it('comes back from opening when the server went away in between, or the bridge failed', async () => {
    const gone = form(async () => found, async () => ({ ok: false, why: 'unreachable' }));
    expect(await gone.go('bot.example.com')).toBe(false);
    expect(gone.shown.at(-1)).toEqual({ kind: 'failed', why: 'unreachable' });
    const broken = form(async () => { throw new Error('no handler'); });
    expect(await broken.go('bot.example.com')).toBe(false);
    expect(broken.shown.at(-1)).toEqual({ kind: 'failed', why: 'unreachable' });
  });

  it('goes nowhere once the person went back', async () => {
    const f = form(async () => found);
    expect(await f.go('bot.example.com', () => false)).toBe(false);
    expect(f.shown).toEqual([{ kind: 'checking' }]);
    expect(f.bridge.use).not.toHaveBeenCalled();
  });
});
