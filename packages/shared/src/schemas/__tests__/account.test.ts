import { describe, expect, it } from 'vitest';

import {
  changeEmailSchema,
  changePasswordSchema,
  confirmEmailChangeSchema,
  deleteAccountSchema,
} from '../account';

describe('account schemas', () => {
  it('changePassword: current optional (Google-only owners), new follows the policy length', () => {
    expect(changePasswordSchema.parse({ newPassword: 'amber-lantern-quartz-77' })).toEqual({
      newPassword: 'amber-lantern-quartz-77',
    });
    expect(changePasswordSchema.safeParse({ newPassword: 'short' }).success).toBe(false);
    expect(
      changePasswordSchema.safeParse({
        currentPassword: 'x'.repeat(129),
        newPassword: 'amber-lantern-quartz-77',
      }).success,
    ).toBe(false);
  });

  it('changeEmail normalises the new address', () => {
    expect(changeEmailSchema.parse({ newEmail: ' New@Example.COM ' })).toEqual({
      newEmail: 'new@example.com',
    });
    expect(changeEmailSchema.safeParse({ newEmail: 'nope' }).success).toBe(false);
  });

  it('confirmEmailChange needs a token', () => {
    expect(confirmEmailChangeSchema.safeParse({ token: '' }).success).toBe(false);
    expect(confirmEmailChangeSchema.parse({ token: 't' })).toEqual({ token: 't' });
  });

  it('confirms an account deletion with the typed username only (multi-user)', () => {
    expect(deleteAccountSchema.parse({ username: '  jane ' })).toEqual({ username: 'jane' });
    expect(deleteAccountSchema.safeParse({ username: '' }).success).toBe(false);
    expect(deleteAccountSchema.safeParse({ username: 'jane', password: 'x' }).success).toBe(false);
  });
});
