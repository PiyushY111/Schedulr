import { describe, expect, it } from 'vitest';

import { validatePasswordStrength } from '../password-policy';

describe('validatePasswordStrength', () => {
  it('accepts a long, uncommon password', () => {
    expect(validatePasswordStrength('violet-teapot-orbit-42')).toEqual({ ok: true });
  });

  it.each([
    ['11 characters', 'a'.repeat(11), 'too_short'],
    ['129 characters', 'a'.repeat(129), 'too_long'],
    ['a common password', 'qwerty123456', 'common'],
    ['a common password in different case', 'QWERTY123456', 'common'],
  ])('rejects %s', (_label, password, reason) => {
    expect(validatePasswordStrength(password)).toEqual({ ok: false, reason });
  });
});
