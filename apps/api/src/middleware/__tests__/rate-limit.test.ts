import express from 'express';
import type { Express } from 'express';
import { Redis } from 'ioredis';
import type { RateLimiterRedis } from 'rate-limiter-flexible';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { flushTestRedis } from '@scheduler/testing';

import { silentLogger } from '../../__tests__/helpers';
import { hashToken } from '../../lib/tokens';
import { errorHandler } from '../error-handler';
import { createRateLimiter, emailKey, RATE_LIMITS, rateLimit } from '../rate-limit';
import type { RateLimitRule } from '../rate-limit';
import { requestId } from '../request-id';

const TWO_PER_MINUTE: RateLimitRule = { keyPrefix: 'test:two', points: 2, durationSec: 60 };

function limitedApp(redis: Redis, rule: RateLimitRule = TWO_PER_MINUTE): Express {
  const app = express();
  app.use(requestId());
  app.get(
    '/limited',
    rateLimit(createRateLimiter(redis, rule), (req) => req.get('x-key') ?? 'none'),
    (_req, res) => {
      res.json({ ok: true });
    },
  );
  app.use(errorHandler(silentLogger));
  return app;
}

let redis: Redis;

beforeAll(() => {
  redis = new Redis(inject('redisUrl'));
});

afterAll(async () => {
  await redis.quit();
});

beforeEach(async () => {
  await flushTestRedis(redis);
});

describe('rateLimit (real Redis)', () => {
  it('returns 429 RATE_LIMITED with Retry-After once the limit is spent', async () => {
    // Arrange
    const app = limitedApp(redis);
    await request(app).get('/limited').set('x-key', 'a').expect(200);
    await request(app).get('/limited').set('x-key', 'a').expect(200);

    // Act
    const res = await request(app).get('/limited').set('x-key', 'a');

    // Assert
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(60);
  });

  it('blocks for blockDurationSec, not just until the window ends (lockout)', async () => {
    const lockout = { keyPrefix: 'test:lock', points: 1, durationSec: 1, blockDurationSec: 120 };
    const app = limitedApp(redis, lockout);
    await request(app).get('/limited').set('x-key', 'a').expect(200);

    const res = await request(app).get('/limited').set('x-key', 'a');

    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(60);
  });

  it('counts keys independently', async () => {
    const app = limitedApp(redis);
    await request(app).get('/limited').set('x-key', 'a');
    await request(app).get('/limited').set('x-key', 'a');

    await request(app).get('/limited').set('x-key', 'b').expect(200);
  });

  it('namespaces counters under rl:<keyPrefix>', async () => {
    await request(limitedApp(redis)).get('/limited').set('x-key', 'a');

    expect(await redis.keys('rl:*')).toEqual(['rl:test:two:a']);
  });

  it('falls back to an in-memory limiter when Redis is unavailable', async () => {
    const offline = new Redis('redis://127.0.0.1:1', {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    });
    const app = limitedApp(offline);

    await request(app).get('/limited').set('x-key', 'a').expect(200);
    await request(app).get('/limited').set('x-key', 'a').expect(200);
    const res = await request(app).get('/limited').set('x-key', 'a');

    expect(res.status).toBe(429);
    offline.disconnect();
  });
});

describe('rateLimit when the limiter itself fails', () => {
  it('forwards the error (500) instead of letting the request through', async () => {
    const broken = {
      consume: () => Promise.reject(new Error('limiter exploded')),
    } as unknown as RateLimiterRedis;
    const app = express();
    app.use(requestId());
    app.get(
      '/limited',
      rateLimit(broken, () => 'k'),
      (_req, res) => res.json({ ok: true }),
    );
    app.use(errorHandler(silentLogger));

    const res = await request(app).get('/limited');

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL');
  });
});

describe('RATE_LIMITS', () => {
  it('defines every limit the Phase 2 milestones apply', () => {
    expect(RATE_LIMITS).toMatchObject({
      loginIp: { keyPrefix: 'login:ip', points: 20, durationSec: 900 },
      loginEmail: { keyPrefix: 'login:email', points: 5, durationSec: 900, blockDurationSec: 900 },
      signupIp: { keyPrefix: 'signup:ip', points: 5, durationSec: 3_600 },
      forgotEmail: { keyPrefix: 'forgot:email', points: 3, durationSec: 3_600 },
      forgotIp: { keyPrefix: 'forgot:ip', points: 10, durationSec: 3_600 },
      verifyResendUser: { keyPrefix: 'verify-resend:user', points: 3, durationSec: 3_600 },
      usernameCheckIp: { keyPrefix: 'username-check:ip', points: 60, durationSec: 60 },
      avatarUser: { keyPrefix: 'avatar:user', points: 10, durationSec: 3_600 },
    });
  });
});

describe('emailKey', () => {
  it('hashes the normalised email so raw addresses never reach Redis', () => {
    expect(emailKey('  Jane@Example.COM ')).toBe(hashToken('jane@example.com'));
  });
});
