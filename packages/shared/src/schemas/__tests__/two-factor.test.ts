import { describe, expect, it } from 'vitest';

import { recoveryCodeSchema, totpCodeSchema, twoFactorVerifySchema } from '../two-factor';

describe('totpCodeSchema', () => {
  it.each([
    ['123456', '123456'],
    ['123 456', '123456'],
    [' 123-456 ', '123456'],
  ])('accepts %j as %s (paste with spaces and dashes)', (input, expected) => {
    expect(totpCodeSchema.parse(input)).toBe(expected);
  });

  it.each(['12345', '1234567', '12345a', '', '１２３４５６'])('rejects %j', (input) => {
    expect(totpCodeSchema.safeParse(input).success).toBe(false);
  });
});

describe('recoveryCodeSchema', () => {
  it.each([
    ['abcd-efgh-23', 'abcdefgh23'],
    ['ABCD EFGH 23', 'abcdefgh23'],
    ['abcdefgh23', 'abcdefgh23'],
  ])('normalises %j to %s', (input, expected) => {
    expect(recoveryCodeSchema.parse(input)).toBe(expected);
  });

  it.each(['abcd-efgh-2', 'abcd-efgh-189', 'abcd-efgh-0!', ''])('rejects %j', (input) => {
    expect(recoveryCodeSchema.safeParse(input).success).toBe(false);
  });
});

describe('twoFactorVerifySchema', () => {
  it('takes either an authenticator code or a recovery code', () => {
    expect(twoFactorVerifySchema.parse({ code: '123456' })).toEqual({ code: '123456' });
    expect(twoFactorVerifySchema.parse({ recoveryCode: 'abcd-efgh-23' })).toEqual({
      recoveryCode: 'abcdefgh23',
    });
  });

  it('refuses both at once, neither, and unknown fields', () => {
    expect(
      twoFactorVerifySchema.safeParse({ code: '123456', recoveryCode: 'abcdefgh23' }).success,
    ).toBe(false);
    expect(twoFactorVerifySchema.safeParse({}).success).toBe(false);
    expect(twoFactorVerifySchema.safeParse({ code: '123456', extra: 1 }).success).toBe(false);
  });
});
