import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../api-client.ts';
import { createQueryClient, shouldRetryQuery } from '../query-client.ts';
import { notifyRateLimited } from '../rate-limit-toast.tsx';

beforeEach(() => {
  vi.mocked(notifyRateLimited).mockClear();
});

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

vi.mock('../rate-limit-toast.tsx', () => ({ notifyRateLimited: vi.fn() }));

const rateLimited = new ApiError({
  message: 'Too many requests',
  code: 'RATE_LIMITED',
  status: 429,
  retryAfterSec: 12,
});

describe('RATE_LIMITED handling (Phase 8 M1)', () => {
  it('shows the countdown toast when a query is rate limited', async () => {
    const client = createQueryClient();
    client.setDefaultOptions({ queries: { retry: false } });

    await client
      .query({ queryKey: ['x'], queryFn: () => Promise.reject(rateLimited) })
      .catch(() => undefined);

    expect(notifyRateLimited).toHaveBeenCalledWith(12);
  });

  it('leaves it to mutations that handle their own rate limit (meta.handlesRateLimit)', async () => {
    const client = createQueryClient();
    const mutation = client.getMutationCache().build(client, {
      mutationFn: () => Promise.reject(rateLimited),
      meta: { handlesRateLimit: true },
    });

    await mutation.execute(undefined).catch(() => undefined);

    expect(notifyRateLimited).not.toHaveBeenCalled();
  });
});
