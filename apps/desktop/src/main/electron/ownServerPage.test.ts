/** The app's own pages about the person's server (electron/ownServerPage.ts): nothing typed or answered runs in them. */
import { describe, expect, it } from 'vitest';
import { actionOf, localPage, type LocalPage } from './ownServerPage';
import { ownText } from './ownServerText';

const origin = 'https://bot.example.com';

describe('the local pages', () => {
  it('hear their own buttons and nothing else', () => {
    expect(actionOf('https://own-server.invalid/connect?address=bot.example.com%3A8443')).toEqual({ do: 'connect', address: 'bot.example.com:8443' });
    expect(actionOf('https://own-server.invalid/retry?')).toEqual({ do: 'retry' });
    for (const url of ['https://own-server.invalid/', 'https://own-server.invalid/quit', 'https://own-server.invalid.example/retry', `${origin}/retry`, 'about:blank']) expect(actionOf(url), url).toBeNull();
  });
  it('offer only buttons that are heard', () => {
    const pages: LocalPage[] = [{ kind: 'address', typed: '', back: true, computer: true, stops: true }, { kind: 'sorry', origin, why: 'certificate' }, { kind: 'opening', origin }];
    const asked = pages.flatMap((p) => [...localPage(p).matchAll(/<form action="([^"]+)"/g)].map((m) => actionOf(m[1]!)?.do));
    expect(asked).toEqual(['connect', 'back', 'computer', 'retry', 'change']);
  });
  it('show what was typed as text', () => {
    const html = localPage({ kind: 'address', typed: '"><img src=x onerror=alert(1)>', why: 'address' });
    expect(html).not.toContain('<img');
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/<script|<link|src=(?!x)/);
  });
  it('have their words in English and Italian, and English elsewhere', () => {
    expect(ownText('unreachable', { host: '$&' }, 'en')).toContain('Can’t reach $&.');
    expect(ownText('retry', {}, 'it')).toBe('Riprova');
    expect(ownText('retry', {}, 'de')).toBe('Try again');
  });
});
