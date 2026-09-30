import { describe, expect, it } from 'vitest';

import { ERROR_CODES, ErrorCode, isErrorCode } from '../error-codes';

describe('ErrorCode', () => {
  it('uses each key as its own value', () => {
    for (const [key, value] of Object.entries(ErrorCode)) {
      expect(value).toBe(key);
    }
  });

  it('recognises known codes only', () => {
    expect(isErrorCode('NOT_FOUND')).toBe(true);
    expect(isErrorCode('NOPE')).toBe(false);
    expect(ERROR_CODES).toContain('INTERNAL');
  });
});
