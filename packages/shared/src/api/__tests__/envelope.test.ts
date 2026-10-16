import { describe, expect, it } from 'vitest';

import { ErrorCode } from '../../errors/error-codes';
import { apiFailure, apiFailureSchema, apiSuccess } from '../envelope';

describe('api envelope', () => {
  it('wraps data in a success envelope', () => {
    expect(apiSuccess({ id: 1 })).toEqual({ success: true, data: { id: 1 } });
  });

  it('includes meta only when given', () => {
    expect(apiSuccess([], { cursor: null, total: 0 })).toEqual({
      success: true,
      data: [],
      meta: { cursor: null, total: 0 },
    });
  });

  it('builds a failure envelope without undefined details', () => {
    const body = apiFailure({ code: ErrorCode.NOT_FOUND, message: 'Missing', requestId: 'req-1' });

    expect(body).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Missing', requestId: 'req-1' },
    });
    expect(body.error).not.toHaveProperty('details');
  });

  it('keeps details when given', () => {
    const body = apiFailure({
      code: ErrorCode.VALIDATION_FAILED,
      message: 'Invalid',
      requestId: 'req-2',
      details: { field: 'email' },
    });

    expect(body.error.details).toEqual({ field: 'email' });
  });

  it('parses failure bodies, tolerating codes the client does not know yet', () => {
    const parsed = apiFailureSchema.parse({
      success: false,
      error: { code: 'SOME_FUTURE_CODE', message: 'x', requestId: 'r' },
    });

    expect(parsed.error.code).toBe('SOME_FUTURE_CODE');
  });

  it.each([
    { success: true, data: {} },
    { success: false, error: { message: 'x', requestId: 'r' } },
    { success: false, error: { code: '', message: 'x', requestId: 'r' } },
  ])('rejects a body that is not a failure envelope: %j', (body) => {
    expect(apiFailureSchema.safeParse(body).success).toBe(false);
  });
});
