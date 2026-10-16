import { describe, expect, it } from 'vitest';

import {
  AppError,
  ConflictError,
  ForbiddenError,
  GoneError,
  NotFoundError,
  RateLimitError,
  ServiceUnavailableError,
  UnauthorizedError,
  ValidationError,
} from '../errors';

describe('AppError family', () => {
  it.each([
    [new ValidationError('x'), 400, 'VALIDATION_FAILED'],
    [new UnauthorizedError(), 401, 'UNAUTHORIZED'],
    [new ForbiddenError(), 403, 'FORBIDDEN'],
    [new NotFoundError(), 404, 'NOT_FOUND'],
    [new ConflictError('x'), 409, 'CONFLICT'],
    [new RateLimitError(), 429, 'RATE_LIMITED'],
    [new ServiceUnavailableError(), 503, 'SERVICE_UNAVAILABLE'],
  ])('%o has status %i and code %s', (error, status, code) => {
    expect(error).toBeInstanceOf(AppError);
    expect(error.status).toBe(status);
    expect(error.code).toBe(code);
  });

  it.each(['LINK_USED', 'LINK_EXPIRED', 'LINK_REVOKED', 'POLL_CLOSED', 'POLL_FINALIZED'] as const)(
    'GoneError(%s) is a 410 that keeps its specific code (Phase 11)',
    (code) => {
      const error = new GoneError(code, 'This link has already been used');

      expect(error).toBeInstanceOf(AppError);
      expect(error.status).toBe(410);
      expect(error.code).toBe(code);
      expect(error.expose).toBe(true);
      expect(error.name).toBe('GoneError');
    },
  );

  it('exposes client errors and hides server errors by default', () => {
    expect(new NotFoundError().expose).toBe(true);
    expect(new ServiceUnavailableError().expose).toBe(false);
    expect(new AppError('INTERNAL', 500, 'x').expose).toBe(false);
  });

  it('keeps the cause and uses the subclass name', () => {
    const cause = new Error('root');
    const error = new ConflictError('x', { cause });

    expect(error.cause).toBe(cause);
    expect(error.name).toBe('ConflictError');
  });
});
