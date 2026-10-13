import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { signTrackingToken } from '@scheduler/email-engine/tracking';

import { silentLogger } from '../../../__tests__/helpers';
import { errorHandler } from '../../../middleware/error-handler';
import type { PolicyLimiter } from '../../../middleware/rate-limit';
import { requestId } from '../../../middleware/request-id';
import type { TrackingRepository } from '../tracking.repository';
import { PIXEL_GIF, trackingRoutes } from '../tracking.routes';
import { createTrackingService } from '../tracking.service';

const NOW = Date.UTC(2026, 10, 2, 9);
const MESSAGE = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const STORED = 'https://meet.google.com/abc-defg-hij';
const keys = { active: 'tracking-secret-for-tests-0123456789abcdef' };

const allowAll: PolicyLimiter = {
  policy: { name: 'email-tracking-ip', limit: 300, windowMs: 60_000, onRedisError: 'open' },
  consume: () => Promise.resolve({ allowed: true, limit: 300, remaining: 299, resetMs: 60_000 }),
};

function setup({ failing = false } = {}) {
  const repository: TrackingRepository = {
    findMessage: vi.fn(() =>
      failing
        ? Promise.reject(new Error('db down'))
        : Promise.resolve({ trackingEnabled: true, sentAt: NOW - 3_600_000 }),
    ),
    findLink: vi.fn((_id: string, index: number) => Promise.resolve(index === 0 ? STORED : null)),
    lastEventAt: vi.fn(() => Promise.resolve(null)),
    recordEvent: vi.fn(() => Promise.resolve()),
  };
  const service = createTrackingService({ repository, keys, clock: { now: () => NOW } });
  const logger = { ...silentLogger, error: vi.fn() };
  const app = express();
  app.use(requestId());
  app.use('/api/v1/email', trackingRoutes(service, allowAll, logger));
  app.use(errorHandler(silentLogger));
  return { app, repository, logger };
}

const token = (kind: 'open' | 'click', index = 0) =>
  signTrackingToken({ kind, messageId: MESSAGE, index }, keys, NOW);

describe('tracking routes (Phase 10 M8)', () => {
  it('redirects a valid click to the stored URL, privately', async () => {
    // Arrange
    const { app, repository } = setup();

    // Act
    const res = await request(app).get(`/api/v1/email/t/c/${token('click')}`);

    // Assert
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(STORED);
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.headers['x-robots-tag']).toBe('noindex');
    expect(repository.recordEvent).toHaveBeenCalledWith(
      MESSAGE,
      'CLICKED',
      expect.objectContaining({ index: 0 }),
      NOW,
    );
  });

  it('ignores a ?url= parameter (no open redirect)', async () => {
    const { app } = setup();

    const res = await request(app).get(
      `/api/v1/email/t/c/${token('click')}?url=https://evil.example/phish`,
    );

    expect(res.headers.location).toBe(STORED);
  });

  it.each([
    ['an unknown link', () => token('click', 7)],
    ['a forged token', () => 'abc.def'],
    ['an open token', () => token('open')],
  ])('answers 404 with a page, not a redirect, for %s', async (_case, make) => {
    const { app, repository } = setup();

    const res = await request(app).get(`/api/v1/email/t/c/${make()}?url=https://evil.example/`);

    expect(res.status).toBe(404);
    expect(res.headers.location).toBeUndefined();
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).not.toContain('evil.example');
    expect(repository.recordEvent).not.toHaveBeenCalled();
  });

  it('serves the GIF and records the open for a valid pixel', async () => {
    const { app, repository } = setup();

    const res = await request(app).get(`/api/v1/email/t/o/${token('open')}.gif`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/gif');
    expect(Buffer.from(res.body as Buffer)).toEqual(PIXEL_GIF);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(repository.recordEvent).toHaveBeenCalledWith(MESSAGE, 'OPENED', expect.anything(), NOW);
  });

  it('serves the same GIF, and records nothing, for an invalid pixel token', async () => {
    const { app, repository } = setup();

    const res = await request(app).get('/api/v1/email/t/o/not-a-token.gif');

    expect(res.status).toBe(200);
    expect(Buffer.from(res.body as Buffer)).toEqual(PIXEL_GIF);
    expect(repository.recordEvent).not.toHaveBeenCalled();
  });

  it('still serves the GIF when recording fails, and logs it', async () => {
    const { app, logger } = setup({ failing: true });

    const res = await request(app).get(`/api/v1/email/t/o/${token('open')}.gif`);

    expect(res.status).toBe(200);
    expect(logger.error).toHaveBeenCalled();
  });
});
