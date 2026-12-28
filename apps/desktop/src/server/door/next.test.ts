import { expect, it } from 'vitest';
import { DOOR_ASSETS } from './pages';

const ORIGIN = 'https://bot.example.com';
const script = Object.entries(DOOR_ASSETS).find(([path]) => path.endsWith('login.js'))![1].body;
const source = /const next = \(\) => \{[\s\S]*?\n\};/.exec(script)![0];
const next = (to: string): string => new Function('location', `${source}; return next();`)({ search: `?next=${encodeURIComponent(to)}`, origin: ORIGIN }) as string;
const lands = (to: string): string => new URL(next(to), ORIGIN).href;

it('after signing in, opens an address of this server and never another site', () => {
  expect(lands('/chat?a=1#b')).toBe(`${ORIGIN}/chat?a=1#b`);
  for (const to of ['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)', '/\t/evil.com', '/./\\evil.com', '/a/..//evil.com', '/.//evil.com']) {
    expect(new URL(lands(to)).origin, to).toBe(ORIGIN);
  }
});
