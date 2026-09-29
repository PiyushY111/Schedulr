import { describe, expect, it } from 'vitest';

import { ApiError } from '../api-client.ts';
import { createQueryClient, shouldRetryQuery } from '../query-client.ts';

describe('QueryClient configuration', () => {
  it('does not retry 4xx ApiError responses', () => {
    const error400 = new ApiError({
      message: 'Bad Request',
      code: 'VALIDATION_ERROR',
      status: 400,
    });
    const error404 = new ApiError({
      message: 'Not Found',
      code: 'NOT_FOUND',
      status: 404,
    });

    expect(shouldRetryQuery(0, error400)).toBe(false);
    expect(shouldRetryQuery(1, error400)).toBe(false);
    expect(shouldRetryQuery(0, error404)).toBe(false);
  });

  it('retries 5xx ApiError up to 2 times', () => {
    const error500 = new ApiError({
      message: 'Server Error',
      code: 'INTERNAL',
      status: 500,
    });

    expect(shouldRetryQuery(0, error500)).toBe(true);
    expect(shouldRetryQuery(1, error500)).toBe(true);
    expect(shouldRetryQuery(2, error500)).toBe(false);
  });

  it('retries network errors up to 2 times', () => {
    const networkError = new Error('Failed to fetch');

    expect(shouldRetryQuery(0, networkError)).toBe(true);
    expect(shouldRetryQuery(1, networkError)).toBe(true);
    expect(shouldRetryQuery(2, networkError)).toBe(false);
  });

  it('creates query client with configured default options', () => {
    const client = createQueryClient();
    const defaultOptions = client.getDefaultOptions();

    expect(defaultOptions.queries?.staleTime).toBe(30_000);
    expect(defaultOptions.queries?.gcTime).toBe(300_000);
    expect(defaultOptions.mutations?.retry).toBe(false);
  });
});
