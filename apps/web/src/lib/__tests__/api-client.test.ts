import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';

import { server } from '../../test/server.ts';
import { ApiClient, ApiError } from '../api-client.ts';

const baseUrl = 'http://localhost:5173/api/v1';

const handlers = [
  // Unsafe methods fetch a CSRF token first (see api-client-csrf.test.ts).
  http.get(`${baseUrl}/auth/csrf`, () =>
    HttpResponse.json({ success: true, data: { token: 't' } }),
  ),
  http.get(`${baseUrl}/success`, () => {
    return HttpResponse.json({
      success: true,
      data: { message: 'hello world', id: 42 },
    });
  }),

  http.post(`${baseUrl}/echo`, async ({ request }) => {
    const body = await request.json();
    return HttpResponse.json({
      success: true,
      data: body,
    });
  }),

  http.put(`${baseUrl}/echo`, async ({ request }) => {
    const body = await request.json();
    return HttpResponse.json({
      success: true,
      data: body,
    });
  }),

  http.patch(`${baseUrl}/echo`, async ({ request }) => {
    const body = await request.json();
    return HttpResponse.json({
      success: true,
      data: body,
    });
  }),

  http.delete(`${baseUrl}/echo`, () => {
    return HttpResponse.json({
      success: true,
      data: { deleted: true },
    });
  }),

  http.get(`${baseUrl}/failure`, () => {
    return HttpResponse.json(
      {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Requested resource does not exist',
          requestId: 'req-abc-123',
        },
      },
      { status: 404 },
    );
  }),

  http.get(`${baseUrl}/html-error`, () => {
    return new HttpResponse('<html><body>500 Internal Server Error</body></html>', {
      status: 500,
      headers: { 'Content-Type': 'text/html' },
    });
  }),

  http.get(`${baseUrl}/slow`, async () => {
    await new Promise((res) => setTimeout(res, 200));
    return HttpResponse.json({ success: true, data: 'done' });
  }),

  http.get(`${baseUrl}/query-test`, ({ request }) => {
    const url = new URL(request.url);
    const search = url.searchParams.get('q');
    return HttpResponse.json({
      success: true,
      data: { queryReceived: search },
    });
  }),
];

describe('ApiClient', () => {
  const client = new ApiClient(baseUrl);

  beforeEach(() => {
    server.use(...handlers);
  });

  it('unwraps success envelope data on GET', async () => {
    const data = await client.get<{ message: string; id: number }>('/success');
    expect(data).toEqual({ message: 'hello world', id: 42 });
  });

  it('returns data with the envelope meta when asked', async () => {
    server.use(
      http.get(`${baseUrl}/page`, () =>
        HttpResponse.json({ success: true, data: [1, 2], meta: { nextCursor: 'c2' } }),
      ),
    );

    await expect(client.getWithMeta<number[]>('/page')).resolves.toEqual({
      data: [1, 2],
      meta: { nextCursor: 'c2' },
    });
    await expect(client.getWithMeta<{ message: string }>('/success')).resolves.toEqual({
      data: { message: 'hello world', id: 42 },
      meta: {},
    });
  });

  it('sends JSON body and unwraps data on POST', async () => {
    const result = await client.post<{ name: string }>('/echo', { name: 'Alice' });
    expect(result).toEqual({ name: 'Alice' });
  });

  it('sends JSON body and unwraps data on PUT and PATCH', async () => {
    const putResult = await client.put<{ name: string }>('/echo', { name: 'Bob' });
    expect(putResult).toEqual({ name: 'Bob' });

    const patchResult = await client.patch<{ name: string }>('/echo', { name: 'Charlie' });
    expect(patchResult).toEqual({ name: 'Charlie' });
  });

  it('unwraps data on DELETE', async () => {
    const deleteResult = await client.delete<{ deleted: boolean }>('/echo');
    expect(deleteResult).toEqual({ deleted: true });
  });

  it('unwraps failure envelope and throws typed ApiError', async () => {
    try {
      await client.get('/failure');
      expect.unreachable('Should have thrown ApiError');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.code).toBe('NOT_FOUND');
      expect(apiErr.message).toBe('Requested resource does not exist');
      expect(apiErr.status).toBe(404);
      expect(apiErr.requestId).toBe('req-abc-123');
    }
  });

  it('handles non-JSON 500 server errors gracefully', async () => {
    try {
      await client.get('/html-error');
      expect.unreachable('Should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.status).toBe(500);
      expect(apiErr.code).toBe('INTERNAL');
    }
  });

  it('appends query parameters correctly', async () => {
    const result = await client.get<{ queryReceived: string }>('/query-test', {
      query: { q: 'vitest-test' },
    });
    expect(result).toEqual({ queryReceived: 'vitest-test' });
  });

  it('respects AbortSignal for request cancellation', async () => {
    const controller = new AbortController();
    const promise = client.get('/slow', { signal: controller.signal });
    controller.abort();

    await expect(promise).rejects.toThrow();
  });
});
