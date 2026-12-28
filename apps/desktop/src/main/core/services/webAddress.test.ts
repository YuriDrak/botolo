import { describe, expect, it, vi } from 'vitest';
import { openSignIn, signInReturn } from '../context';

const ctx = (webAddress?: string) => {
  const openExternal = vi.fn();
  return { openExternal, ctx: { deps: { openExternal, webAddress }, gateway: { port: 7890 } } as unknown as Parameters<typeof signInReturn>[0] };
};

describe('where an app\'s sign-in returns to', () => {
  it('this computer, whose browser is opened, as on a desktop', async () => {
    const c = ctx();
    expect(signInReturn(c.ctx, '/apps/signed-in')).toBe('http://127.0.0.1:7890/apps/signed-in');
    await openSignIn(c.ctx, 'https://a.example');
    expect(c.openExternal).toHaveBeenCalledWith('https://a.example');
  });

  it('a server\'s own web page, which opens the sign-in itself', async () => {
    const c = ctx('https://bots.example.com');
    expect(signInReturn(c.ctx, '/apps/signed-in')).toBe('https://bots.example.com/apps/signed-in');
    await openSignIn(c.ctx, 'https://a.example');
    expect(c.openExternal).not.toHaveBeenCalled();
  });
});
