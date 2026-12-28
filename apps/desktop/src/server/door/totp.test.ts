import { expect, it } from 'vitest';
import { base32, newTotpSecret, totpCode, totpStep, unbase32 } from './totp';

it('gives the codes of RFC 6238 (SHA-1, their last six digits)', () => {
  const secret = base32(Buffer.from('12345678901234567890'));
  expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']] as const) {
    expect(totpCode(secret, Math.floor(seconds / 30))).toBe(code);
  }
});

it('takes a code one step off, no more, and nothing that isn’t six digits', () => {
  const secret = newTotpSecret();
  expect(unbase32(secret)).toHaveLength(20);
  const now = 1_800_000_000_000, at = now / 30_000;
  for (const d of [-1, 0, 1]) expect(totpStep(secret, totpCode(secret, at + d), now)).not.toBeNull();
  const near = [-1, 0, 1].map((d) => totpCode(secret, at + d));
  for (const d of [-3, -2, 2, 3]) { const c = totpCode(secret, at + d); if (!near.includes(c)) expect(totpStep(secret, c, now)).toBeNull(); }
  for (const c of ['', '12345', `${near[1]}0`, 'abcdef', ' 12345']) expect(totpStep(secret, c, now)).toBeNull();
});
