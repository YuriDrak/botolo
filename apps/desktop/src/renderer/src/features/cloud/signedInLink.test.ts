import { describe, expect, it } from 'vitest';
import { pastedSignIn } from './signedInLink';

describe('a pasted sign-in link', () => {
  it('gives its code and state', () => {
    expect(pastedSignIn('  appubot://cloud/signed-in?code=a1_B-2&state=s.T~3\n')).toEqual({ code: 'a1_B-2', state: 's.T~3' });
    expect(pastedSignIn('appubot://cloud/signed-in?state=s&code=c')).toEqual({ code: 'c', state: 's' });
  });
  it('is that link and nothing else', () => {
    for (const s of [
      '', 'code=a&state=b', 'https://appu.bot/app/signed-in?code=a&state=b', 'https://evil.example/?x=appubot://cloud/signed-in?code=a&state=b',
      'appubot://cloud/signed-in', 'appubot://cloud/signed-in-too?code=a&state=b', 'appubot://cloud/signed-in/x?code=a&state=b', 'appubot://apps/signed-in?code=a&state=b',
      'appubot://cloud/signed-in?code=a', 'appubot://cloud/signed-in?code=&state=b', 'appubot://cloud/signed-in?code=a%20b&state=c', 'appubot://cloud/signed-in?code=%3Cb%3E&state=c',
      'appubot://cloud/signed-in?code=a&state=%', `appubot://cloud/signed-in?code=${'a'.repeat(513)}&state=b`, 'appubot://cloud/signed-in?code=a&state=b hello',
    ]) expect(pastedSignIn(s), s).toBeNull();
  });
});
