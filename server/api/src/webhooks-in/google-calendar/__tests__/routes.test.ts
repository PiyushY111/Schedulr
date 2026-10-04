import { createHash } from 'node:crypto';

import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';

import { silentLogger } from '../../../__tests__/helpers';
import { errorHandler } from '../../../middleware/error-handler';
import type { PolicyLimiter } from '../../../middleware/rate-limit';
import { requestId } from '../../../middleware/request-id';
import { GOOGLE_CALENDAR_WEBHOOK_PATH, googleCalendarWebhookRoutes } from '../routes';

const CHANNEL = '9f6f1f0e-2d1c-4a7b-8e5f-1c2d3e4f5a6b';
const TOKEN = 'channel-token-from-google';
const stored = {
  calendarId: '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10',
  resourceId: 'resource-1',
  tokenHash: createHash('sha256').update(TOKEN).digest('hex'),
};

const allowAll: PolicyLimiter = {
  policy: { name: 'webhooks-in', limit: 120, windowMs: 60_000, onRedisError: 'closed' },
  consume: () => Promise.resolve({ allowed: true, limit: 120, remaining: 119, resetMs: 60_000 }),
};

function setup({ known = true, fresh = true } = {}) {
  const repository = {
    findByChannel: vi.fn(() => Promise.resolve(known ? stored : null)),
    recordNotification: vi.fn(() => Promise.resolve(fresh)),
  };
  const queue = { name: 'calendar-sync' as const, add: vi.fn(() => Promise.resolve(undefined)) };
  const app = express();
  app.use(requestId());
  app.use(
    GOOGLE_CALENDAR_WEBHOOK_PATH,
    googleCalendarWebhookRoutes({ repository, queue, limiter: allowAll, logger: silentLogger }),
  );
  app.use(errorHandler(silentLogger));
  return { app, repository, queue };
}

const notify = (app: express.Express, headers: Record<string, string> = {}) =>
  request(app)
    .post(GOOGLE_CALENDAR_WEBHOOK_PATH)
    .set({
      'X-Goog-Channel-ID': CHANNEL,
      'X-Goog-Resource-ID': 'resource-1',
      'X-Goog-Resource-State': 'exists',
      'X-Goog-Channel-Token': TOKEN,
      'X-Goog-Message-Number': '7',
      ...headers,
    });

describe('POST /api/v1/webhooks-in/google/calendar', () => {
  it('acknowledges a change with an empty 200 and queues exactly one incremental sync', async () => {
    const { app, queue, repository } = setup();

    const started = performance.now();
    const res = await notify(app);
    const elapsed = performance.now() - started;

    expect(res.status).toBe(200);
    expect(res.text).toBe('');
    expect(repository.recordNotification).toHaveBeenCalledWith(stored.calendarId, 7n);
    expect(queue.add).toHaveBeenCalledOnce();
    expect(queue.add).toHaveBeenCalledWith(
      'incremental',
      { calendarId: stored.calendarId },
      expect.anything(),
    );
    expect(elapsed).toBeLessThan(50);
  });

  it('treats not_exists like a change', async () => {
    const { app, queue } = setup();

    await notify(app, { 'X-Goog-Resource-State': 'not_exists' }).expect(200);

    expect(queue.add).toHaveBeenCalledOnce();
  });

  it('answers the sync handshake without queuing work', async () => {
    const { app, queue, repository } = setup();

    await notify(app, { 'X-Goog-Resource-State': 'sync' }).expect(200);

    expect(queue.add).not.toHaveBeenCalled();
    expect(repository.recordNotification).not.toHaveBeenCalled();
  });

  it('acknowledges an out-of-order (older) notification without queuing again', async () => {
    const { app, queue } = setup({ fresh: false });

    await notify(app).expect(200);

    expect(queue.add).not.toHaveBeenCalled();
  });

  it('refuses a wrong token with 403', async () => {
    const { app, queue } = setup();

    await notify(app, { 'X-Goog-Channel-Token': 'guess' }).expect(403);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('refuses another resource id with 403', async () => {
    const { app } = setup();

    await notify(app, { 'X-Goog-Resource-ID': 'resource-2' }).expect(403);
  });

  it('answers 404 for an unknown channel (normal right after a renewal)', async () => {
    const { app } = setup({ known: false });

    await notify(app).expect(404);
  });

  it('answers 400 when Google’s headers are missing', async () => {
    const { app } = setup();

    await request(app).post(GOOGLE_CALENDAR_WEBHOOK_PATH).expect(400);
  });

  it('is rate limited per channel', async () => {
    const refusing: PolicyLimiter = {
      ...allowAll,
      consume: vi.fn(() =>
        Promise.resolve({ allowed: false, limit: 120, remaining: 0, resetMs: 10_000 }),
      ),
    };
    const repository = { findByChannel: vi.fn(), recordNotification: vi.fn() };
    const app = express();
    app.use(
      GOOGLE_CALENDAR_WEBHOOK_PATH,
      googleCalendarWebhookRoutes({
        repository,
        queue: { name: 'calendar-sync', add: vi.fn() },
        limiter: refusing,
        logger: silentLogger,
      }),
    );
    app.use(errorHandler(silentLogger));

    await notify(app).expect(429);
    expect(refusing.consume).toHaveBeenCalledWith(CHANNEL);
  });
});
