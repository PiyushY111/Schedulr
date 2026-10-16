import { describe, expect, it } from 'vitest';

import { isErrorCode } from '../error-codes';

const AUTH_CODES = [
  'INVALID_CREDENTIALS',
  'ACCOUNT_LOCKED',
  'OWNER_EXISTS',
  'SIGNUP_CLOSED',
  'TOKEN_INVALID',
  'CSRF_INVALID',
  'EMAIL_TAKEN',
  'USERNAME_TAKEN',
  'GOOGLE_NOT_LINKED',
  'GOOGLE_ALREADY_LINKED',
  'PASSWORD_REQUIRED',
  'UNSUPPORTED_MEDIA',
];

describe('ErrorCode — Phase 2 auth codes', () => {
  it.each(AUTH_CODES)('includes %s', (code) => {
    expect(isErrorCode(code)).toBe(true);
  });
});
