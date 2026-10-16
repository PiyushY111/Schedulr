import express from 'express';
import type { Express } from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { silentLogger } from '../../__tests__/helpers';
import type { ConsumeResult, RateLimitPolicy } from '../../lib/rate-limit/limiter';
import { RedisUnavailableError } from '../../lib/rate-limit/limiter';
import { hashToken } from '../../lib/tokens';
import { errorHandler } from '../error-handler';
import { emailKey, enforce, isRateLimited, rateLimit } from '../rate-limit';
import type { PolicyLimiter } from '../rate-limit';
import { requestId } from '../request-id';

const POLICY: RateLimitPolicy = {
  name: 'test-policy',
  limit: 5,
  windowMs: 60_000,
  onRedisError: 'open',
};

const fakeLimiter = (
  outcome: ConsumeResult | Error,
  policy: RateLimitPolicy = POLICY,
): PolicyLimiter & { consume: ReturnType<typeof vi.fn> } => ({
  policy,
  consume: vi.fn(() =>
    outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome),
  ),
});

function appWith(...limiters: PolicyLimiter[]): Express {
  const app = express();
  app.use(requestId());
  app.get(
    '/x',
    ...limiters.map((limiter) => rateLimit(limiter, (req) => req.get('x-key') ?? 'k')),
    (_req, res) => {
      res.json({ ok: true });
    },
  );
  app.use(errorHandler(silentLogger));
  return app;
}

const allowed: ConsumeResult = { allowed: true, limit: 5, remaining: 3, resetMs: 41_200 };
const refused: ConsumeResult = { allowed: false, limit: 5, remaining: 0, resetMs: 12_100 };

describe('rateLimit middleware', () => {
  it('passes allowed requests on with IETF RateLimit headers', async () => {
    const res = await request(appWith(fakeLimiter(allowed))).get('/x');

    expect(res.status).toBe(200);
    expect(res.headers['ratelimit-policy']).toBe('"test-policy";q=5;w=60');
    expect(res.headers.ratelimit).toBe('"test-policy";r=3;t=42');
  });

  it('answers 429 RATE_LIMITED with Retry-After and retryAfterSeconds', async () => {
    const res = await request(appWith(fakeLimiter(refused))).get('/x');

    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('13');
    expect(res.body).toMatchObject({
      success: false,
      error: { code: 'RATE_LIMITED', details: { retryAfterSeconds: 13 } },
    });
  });

  it('lists every policy that ran on the route', async () => {
    const second = fakeLimiter(allowed, {
      ...POLICY,
      name: 'other',
      limit: 100,
      windowMs: 3_600_000,
    });

    const res = await request(appWith(fakeLimiter(allowed), second)).get('/x');

    expect(res.headers['ratelimit-policy']).toBe('"test-policy";q=5;w=60, "other";q=100;w=3600');
  });

  it('keys the counter by the key function', async () => {
    const limiter = fakeLimiter(allowed);

    await request(appWith(limiter)).get('/x').set('x-key', 'abc');

    expect(limiter.consume).toHaveBeenCalledWith('abc');
  });

  it('fails open when Redis is down and the policy says open', async () => {
    const res = await request(appWith(fakeLimiter(new RedisUnavailableError('down')))).get('/x');

    expect(res.status).toBe(200);
  });

  it('fails closed with 503 when Redis is down and the policy says closed', async () => {
    const closed = fakeLimiter(new RedisUnavailableError('down'), {
      ...POLICY,
      onRedisError: 'closed',
    });

    const res = await request(appWith(closed)).get('/x');

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('treats any limiter failure as a Redis failure (fails per policy)', async () => {
    const res = await request(appWith(fakeLimiter(new TypeError('boom')))).get('/x');

    expect(res.status).toBe(200);
  });

  it('marks its handlers so the route audit can find them', () => {
    expect(isRateLimited(rateLimit(fakeLimiter(allowed), () => 'k'))).toBe(true);
    expect(isRateLimited(() => undefined)).toBe(false);
  });
});

describe('enforce (a limit applied inside a service)', () => {
  it('resolves when allowed', async () => {
    await expect(enforce(fakeLimiter(allowed), 'k')).resolves.toBeUndefined();
  });

  it('throws 429 with Retry-After when over the limit', async () => {
    await expect(enforce(fakeLimiter(refused), 'k')).rejects.toMatchObject({
      status: 429,
      headers: { 'Retry-After': '13' },
    });
  });

  it('applies onRedisError: open passes, closed throws 503', async () => {
    const down = new RedisUnavailableError('down');
    await expect(enforce(fakeLimiter(down), 'k')).resolves.toBeUndefined();
    await expect(
      enforce(fakeLimiter(down, { ...POLICY, onRedisError: 'closed' }), 'k'),
    ).rejects.toMatchObject({ status: 503 });
  });
});

describe('emailKey', () => {
  it('normalises before hashing', () => {
    expect(emailKey('  Jane@Example.COM ')).toBe(hashToken('jane@example.com'));
  });
});
