import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';

import { API, failure } from '../../test/fixtures.ts';
import { server } from '../../test/server.ts';
import { ApiClient, ApiError } from '../api-client.ts';

let client: ApiClient;

beforeEach(() => {
  client = new ApiClient(API); // no token carried over between tests
});

describe('ApiClient CSRF handling', () => {
  it('fetches a token before the first unsafe request, once, and sends it', async () => {
    let csrfFetches = 0;
    const seen: (string | null)[] = [];
    server.use(
      http.get(`${API}/auth/csrf`, () => {
        csrfFetches += 1;
        return HttpResponse.json({ success: true, data: { token: 'tok-1' } });
      }),
      http.post(`${API}/thing`, ({ request }) => {
        seen.push(request.headers.get('X-CSRF-Token'));
        return HttpResponse.json({ success: true, data: { ok: true } });
      }),
    );

    await Promise.all([client.post('/thing', {}), client.post('/thing', {})]);

    expect(csrfFetches).toBe(1);
    expect(seen).toEqual(['tok-1', 'tok-1']);
  });

  it('never sends the token on safe requests', async () => {
    let header: string | null = 'unset';
    server.use(
      http.get(`${API}/safe`, ({ request }) => {
        header = request.headers.get('X-CSRF-Token');
        return HttpResponse.json({ success: true, data: {} });
      }),
    );

    await client.get('/safe');

    expect(header).toBeNull();
  });

  it('adopts a token re-issued in a response header (after login / logout)', async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.get(`${API}/auth/csrf`, () =>
        HttpResponse.json({ success: true, data: { token: 'anon' } }),
      ),
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json(
          { success: true, data: {} },
          { headers: { 'X-CSRF-Token': 'session-tok' } },
        ),
      ),
      http.post(`${API}/thing`, ({ request }) => {
        seen.push(request.headers.get('X-CSRF-Token'));
        return HttpResponse.json({ success: true, data: {} });
      }),
    );

    await client.post('/auth/login', {});
    await client.post('/thing', {});

    expect(seen).toEqual(['session-tok']);
  });

  it('refreshes the token once on CSRF_INVALID and retries', async () => {
    let tokens = 0;
    let attempts = 0;
    server.use(
      http.get(`${API}/auth/csrf`, () => {
        tokens += 1;
        return HttpResponse.json({ success: true, data: { token: `tok-${String(tokens)}` } });
      }),
      http.post(`${API}/thing`, ({ request }) => {
        attempts += 1;
        return request.headers.get('X-CSRF-Token') === 'tok-2'
          ? HttpResponse.json({ success: true, data: { ok: true } })
          : HttpResponse.json(failure('CSRF_INVALID'), { status: 403 });
      }),
    );

    await expect(client.post('/thing', {})).resolves.toEqual({ ok: true });
    expect(attempts).toBe(2);
  });

  it('surfaces CSRF_INVALID if the retry fails too', async () => {
    let attempts = 0;
    server.use(
      http.post(`${API}/thing`, () => {
        attempts += 1;
        return HttpResponse.json(failure('CSRF_INVALID'), { status: 403 });
      }),
    );

    const error = await client.post('/thing', {}).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe('CSRF_INVALID');
    expect(attempts).toBe(2);
  });

  it('exposes Retry-After on errors (seconds)', async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json(failure('ACCOUNT_LOCKED'), {
          status: 429,
          headers: { 'Retry-After': '840' },
        }),
      ),
    );

    const error = (await client
      .post('/auth/login', {})
      .catch((caught: unknown) => caught)) as ApiError;

    expect(error.retryAfterSec).toBe(840);
  });

  it('treats a 204 as success with no body', async () => {
    server.use(http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 204 })));

    await expect(client.post('/auth/logout')).resolves.toBeUndefined();
  });
});
