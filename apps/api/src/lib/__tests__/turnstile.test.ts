import { describe, expect, it, vi } from 'vitest';

import { bookingPageHostnames, createTurnstileVerifier, SITEVERIFY_URL } from '../turnstile';

const ok = (body: object, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

const passing = {
  success: true,
  hostname: 'app.example.com',
  action: 'booking',
  'error-codes': [],
};

function setup(fetchImpl: typeof fetch, secret = 'real-secret') {
  const fetchSpy = vi.fn(fetchImpl);
  const verify = createTurnstileVerifier({
    secret,
    allowedHostnames: ['app.example.com'],
    fetch: fetchSpy,
    timeoutMs: 50,
    idempotencyKey: () => '0f0e8f7a-0000-4000-8000-000000000000',
  });
  return { verify, fetchSpy };
}

describe('verifyTurnstile', () => {
  it('passes a token siteverify accepts for our host and action', async () => {
    const { verify, fetchSpy } = setup(() => ok(passing));

    const result = await verify('tok', { ip: '203.0.113.9', action: 'booking' });

    expect(result).toEqual({ ok: true });
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe(SITEVERIFY_URL);
    const sent = init?.body as URLSearchParams;
    expect(Object.fromEntries(sent)).toEqual({
      secret: 'real-secret',
      response: 'tok',
      remoteip: '203.0.113.9',
      idempotency_key: '0f0e8f7a-0000-4000-8000-000000000000',
    });
  });

  it('fails when siteverify says success:false', async () => {
    const { verify } = setup(() =>
      ok({ success: false, 'error-codes': ['invalid-input-response'] }),
    );

    expect(await verify('tok', { ip: undefined, action: 'booking' })).toEqual({
      ok: false,
      reason: 'rejected',
      errorCodes: ['invalid-input-response'],
    });
  });

  it('fails for a token solved on another hostname', async () => {
    const { verify } = setup(() => ok({ ...passing, hostname: 'evil.example.net' }));

    expect(await verify('tok', { ip: undefined, action: 'booking' })).toMatchObject({
      ok: false,
      reason: 'hostname',
    });
  });

  it('fails for a token solved for another action', async () => {
    const { verify } = setup(() => ok({ ...passing, action: 'login' }));

    expect(await verify('tok', { ip: undefined, action: 'booking' })).toMatchObject({
      ok: false,
      reason: 'action',
    });
  });

  it('fails closed when siteverify times out', async () => {
    const { verify } = setup(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'TimeoutError'));
          });
        }),
    );

    expect(await verify('tok', { ip: undefined, action: 'booking' })).toEqual({
      ok: false,
      reason: 'unavailable',
    });
  });

  it('fails closed on a 5xx or a garbled answer', async () => {
    expect(
      await setup(() => ok({}, 503)).verify('tok', { ip: undefined, action: 'booking' }),
    ).toEqual({ ok: false, reason: 'unavailable' });
    expect(
      await setup(() => Promise.resolve(new Response('<html>'))).verify('tok', {
        ip: undefined,
        action: 'booking',
      }),
    ).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('refuses an empty token without calling siteverify', async () => {
    const { verify, fetchSpy } = setup(() => ok(passing));

    expect(await verify('', { ip: undefined, action: 'booking' })).toMatchObject({
      ok: false,
      reason: 'missing',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('skips hostname and action checks for Cloudflare test secrets (dev and CI)', async () => {
    const { verify } = setup(
      () => ok({ success: true, hostname: 'example.com', action: '' }),
      '1x0000000000000000000000000000000AA',
    );

    expect(await verify('XXXX.DUMMY.TOKEN.XXXX', { ip: undefined, action: 'booking' })).toEqual({
      ok: true,
    });
  });
});

describe('bookingPageHostnames', () => {
  it('lists each host a booking page is served from once', () => {
    expect(
      bookingPageHostnames({
        WEB_PUBLIC_URL: 'https://app.example.com',
        CORS_ORIGINS: ['https://app.example.com', 'https://www.example.com'],
      }),
    ).toEqual(['app.example.com', 'www.example.com']);
  });

  it('includes the embed site (Phase 12): bookings in an embed solve the check there', () => {
    expect(
      bookingPageHostnames({
        WEB_PUBLIC_URL: 'https://app.example.com',
        CORS_ORIGINS: ['https://app.example.com'],
        EMBED_PUBLIC_URL: 'https://embed.app.example.com',
      }),
    ).toEqual(['app.example.com', 'embed.app.example.com']);
  });
});
