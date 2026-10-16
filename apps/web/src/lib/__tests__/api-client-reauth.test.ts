import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { failure } from '../../test/fixtures.ts';
import { server } from '../../test/server.ts';
import { ApiClient, ApiError } from '../api-client.ts';

const baseUrl = 'http://localhost:5173/api/v1';
const reauthRequired = () =>
  HttpResponse.json(failure('REAUTH_REQUIRED', 'Confirm it is you'), { status: 403 });

function serveSensitive(firstStatus: 'reauth' | 'ok' = 'reauth') {
  let calls = 0;
  server.use(
    http.get(`${baseUrl}/auth/csrf`, () =>
      HttpResponse.json({ success: true, data: { token: 't' } }),
    ),
    http.post(`${baseUrl}/me/password`, () => {
      calls += 1;
      if (firstStatus === 'reauth' && calls === 1) return reauthRequired();
      return HttpResponse.json({ success: true, data: { ok: true } });
    }),
  );
  return () => calls;
}

describe('REAUTH_REQUIRED handling (Phase 8 M3)', () => {
  it('asks the handler, then retries the original request once', async () => {
    const calls = serveSensitive();
    const client = new ApiClient(baseUrl);
    const handler = vi.fn(() => Promise.resolve(true));
    client.setReauthHandler(handler);

    const result = await client.post<{ ok: boolean }>('/me/password', { x: 1 });

    expect(result).toEqual({ ok: true });
    expect(handler).toHaveBeenCalledOnce();
    expect(calls()).toBe(2);
  });

  it('rejects with a friendly REAUTH_REQUIRED error when the owner cancels', async () => {
    const calls = serveSensitive();
    const client = new ApiClient(baseUrl);
    client.setReauthHandler(() => Promise.resolve(false));

    const error = await client.post('/me/password', {}).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: 'REAUTH_REQUIRED', status: 403 });
    expect((error as ApiError).message).toMatch(/confirm/i);
    expect(calls()).toBe(1);
  });

  it('does not loop: a second REAUTH_REQUIRED after re-auth is returned as is', async () => {
    server.use(
      http.get(`${baseUrl}/auth/csrf`, () =>
        HttpResponse.json({ success: true, data: { token: 't' } }),
      ),
      http.post(`${baseUrl}/me/password`, reauthRequired),
    );
    const client = new ApiClient(baseUrl);
    const handler = vi.fn(() => Promise.resolve(true));
    client.setReauthHandler(handler);

    await expect(client.post('/me/password', {})).rejects.toMatchObject({
      code: 'REAUTH_REQUIRED',
    });
    expect(handler).toHaveBeenCalledOnce();
  });

  it('passes the error through when no handler is registered', async () => {
    serveSensitive();
    const client = new ApiClient(baseUrl);

    await expect(client.post('/me/password', {})).rejects.toMatchObject({
      code: 'REAUTH_REQUIRED',
    });
  });
});
