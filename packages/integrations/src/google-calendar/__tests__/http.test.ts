import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  ProviderAuthError,
  ProviderConflictError,
  ProviderNotFoundError,
  ProviderPermissionError,
  ProviderRateLimitError,
  ProviderRequestError,
  ProviderResponseError,
  ProviderUnavailableError,
} from '../../errors';
import { createGoogleFetch, GOOGLE_CALENDAR_BASE } from '../http';

import { fixture } from './fixtures';

const server = setupServer();
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

const URL = `${GOOGLE_CALENDAR_BASE}/things`;
const thing = z.object({ ok: z.boolean() });
const googleFetch = createGoogleFetch({ sleep: () => Promise.resolve(), random: () => 0.5 });

function tokens() {
  let n = 0;
  return {
    getAccessToken: vi.fn(() => Promise.resolve(`token-${String(n)}`)),
    forceRefresh: vi.fn(() => Promise.resolve(`token-${String((n += 1))}`)),
  };
}

const get = (auth = tokens()) =>
  googleFetch({ auth, method: 'GET', path: '/things', schema: thing });

describe('googleFetch', () => {
  it('sends the bearer token and parses the body', async () => {
    let authorization: string | null = null;
    server.use(
      http.get(URL, ({ request }) => {
        authorization = request.headers.get('authorization');
        return HttpResponse.json({ ok: true, extra: 'stripped' });
      }),
    );

    await expect(get()).resolves.toEqual({ ok: true });
    expect(authorization).toBe('Bearer token-0');
  });

  it('refreshes once on 401 and retries with the new token', async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.get(URL, ({ request }) => {
        seen.push(request.headers.get('authorization'));
        return seen.length === 1
          ? new HttpResponse(null, { status: 401 })
          : HttpResponse.json({ ok: true });
      }),
    );
    const auth = tokens();

    await expect(get(auth)).resolves.toEqual({ ok: true });
    expect(auth.forceRefresh).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(['Bearer token-0', 'Bearer token-1']);
  });

  it('gives up with ProviderAuthError on a second 401', async () => {
    server.use(http.get(URL, () => new HttpResponse(null, { status: 401 })));

    await expect(get()).rejects.toBeInstanceOf(ProviderAuthError);
  });

  it('maps 429 with Retry-After to a retryable rate-limit error', async () => {
    server.use(
      http.get(URL, () => new HttpResponse(null, { status: 429, headers: { 'Retry-After': '7' } })),
    );

    const error = await get().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProviderRateLimitError);
    expect(error).toMatchObject({ retryable: true, retryAfterMs: 7000 });
  });

  it('maps a 403 rateLimitExceeded to a rate-limit error and other 403s to a permission error', async () => {
    server.use(
      http.get(URL, () => HttpResponse.json(fixture('error-rate-limit'), { status: 403 })),
    );
    await expect(get()).rejects.toMatchObject({
      name: 'ProviderRateLimitError',
      retryAfterMs: null,
    });

    server.use(http.get(URL, () => HttpResponse.json(fixture('error-forbidden'), { status: 403 })));
    const error = await get().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderPermissionError);
    expect(error).toMatchObject({ retryable: false, reason: 'insufficientPermissions' });
  });

  it.each([
    [404, ProviderNotFoundError],
    [410, ProviderNotFoundError],
    [409, ProviderConflictError],
    [400, ProviderRequestError],
  ])('maps %i', async (status, type) => {
    server.use(http.get(URL, () => new HttpResponse(null, { status })));

    await expect(get()).rejects.toBeInstanceOf(type);
  });

  it('retries 5xx twice with jitter, then fails as unavailable', async () => {
    let calls = 0;
    server.use(
      http.get(URL, () => {
        calls += 1;
        return new HttpResponse(null, { status: 503 });
      }),
    );
    const sleep = vi.fn(() => Promise.resolve());

    const error = await createGoogleFetch({ sleep, random: () => 0.5 })({
      auth: tokens(),
      method: 'GET',
      path: '/things',
      schema: thing,
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProviderUnavailableError);
    expect(error).toMatchObject({ retryable: true });
    expect(calls).toBe(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('recovers when a retry succeeds, including after a network error', async () => {
    let calls = 0;
    server.use(
      http.get(URL, () => {
        calls += 1;
        return calls === 1 ? HttpResponse.error() : HttpResponse.json({ ok: true });
      }),
    );

    await expect(get()).resolves.toEqual({ ok: true });
  });

  it('names the schema when the body does not match, without echoing it', async () => {
    server.use(http.get(URL, () => HttpResponse.json({ ok: 'yes', secret: 'ya29.token' })));

    const error = await googleFetch({
      auth: tokens(),
      method: 'GET',
      path: '/things',
      schema: thing,
      schemaName: 'Thing',
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProviderResponseError);
    expect(String(error)).toContain('Thing');
    expect(String(error)).not.toContain('ya29');
  });

  it('sends query and JSON body, and returns undefined for 204', async () => {
    let seen: { url: string; body: unknown } | undefined;
    server.use(
      http.post(URL, async ({ request }) => {
        seen = { url: request.url, body: await request.json() };
        return new HttpResponse(null, { status: 204 });
      }),
    );

    await expect(
      googleFetch({
        auth: tokens(),
        method: 'POST',
        path: '/things',
        query: { a: '1', skip: undefined },
        body: { x: 1 },
      }),
    ).resolves.toBeUndefined();
    expect(seen).toEqual({ url: `${URL}?a=1`, body: { x: 1 } });
  });
});
