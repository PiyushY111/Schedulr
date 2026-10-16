import type { Job } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import { createPushProcessor, PushRetryError } from '../processor';
import type { PushRepository, PushSender } from '../processor';

const USER = '11111111-1111-4111-8111-111111111111';
const BOOKING = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const NOW = Date.UTC(2026, 9, 6, 12);

const sub = (id: string) => ({
  id,
  endpoint: `https://push.example.test/${id}`,
  p256dh: 'p256dh',
  auth: 'auth',
  failureCount: 0,
});

function setup(statuses: Record<string, { statusCode: number; retryAfterMs?: number }>) {
  const repository: PushRepository = {
    subscriptions: vi.fn(() => Promise.resolve(Object.keys(statuses).map(sub))),
    booking: vi.fn(() =>
      Promise.resolve({
        uid: 'bk_1',
        title: 'Intro',
        start: NOW + 3_600_000,
        end: NOW + 5_400_000,
        inviteeName: 'Sam',
        timeZone: 'UTC',
        timeFormat: 'H24' as const,
      }),
    ),
    markSuccess: vi.fn(() => Promise.resolve()),
    recordFailure: vi.fn(() => Promise.resolve(1)),
    remove: vi.fn(() => Promise.resolve()),
    cleanup: vi.fn(() => Promise.resolve(3)),
  };
  const sender: PushSender = {
    send: vi.fn((subscription: { endpoint: string }) => {
      const id = subscription.endpoint.split('/').at(-1) ?? '';
      return Promise.resolve(statuses[id] ?? { statusCode: 201 });
    }),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const processor = createPushProcessor({ repository, sender, clock: { now: () => NOW } });
  const run = (data: object, name = 'push-send') =>
    processor({ name, data, id: 'job-1' } as unknown as Job, { logger } as never);
  return { repository, sender, logger, run };
}

const created = { userId: USER, kind: 'created', bookingId: BOOKING };

describe('push-send', () => {
  it('sends to every device with a 1-hour TTL, high urgency and a booking topic', async () => {
    const { sender, run } = setup({ a: { statusCode: 201 }, b: { statusCode: 201 } });

    await run(created);

    expect(sender.send).toHaveBeenCalledTimes(2);
    expect(sender.send).toHaveBeenCalledWith(
      { endpoint: 'https://push.example.test/a', keys: { p256dh: 'p256dh', auth: 'auth' } },
      expect.stringContaining('"tag":"booking-bk_1"'),
      { TTL: 3600, urgency: 'high', topic: '0b8f3c3e7a524f6e9a1d2f6c1d5e8a90' },
    );
  });

  it('201 → lastSuccessAt now and failures reset', async () => {
    const { repository, run } = setup({ a: { statusCode: 201 } });

    await run(created);

    expect(repository.markSuccess).toHaveBeenCalledWith('a', NOW);
  });

  it('404 / 410 → the subscription is deleted', async () => {
    const { repository, run } = setup({ gone: { statusCode: 410 }, missing: { statusCode: 404 } });

    await run(created);

    expect(repository.remove).toHaveBeenCalledWith('gone');
    expect(repository.remove).toHaveBeenCalledWith('missing');
  });

  it('429 / 5xx → the job is retried after Retry-After (others still sent)', async () => {
    const { repository, run } = setup({
      busy: { statusCode: 429, retryAfterMs: 120_000 },
      fine: { statusCode: 201 },
    });

    const error = await run(created).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(PushRetryError);
    expect((error as PushRetryError).retryAfterMs).toBe(120_000);
    expect(repository.markSuccess).toHaveBeenCalledWith('fine', NOW);
    expect(repository.remove).not.toHaveBeenCalled();
  });

  it('other 4xx → counted; the fifth failure deletes', async () => {
    const { repository, run } = setup({ bad: { statusCode: 400 } });
    vi.mocked(repository.recordFailure).mockResolvedValueOnce(5);

    await run(created);

    expect(repository.recordFailure).toHaveBeenCalledWith('bad');
    expect(repository.remove).toHaveBeenCalledWith('bad');
  });

  it('413 → logged as a payload bug, nothing else', async () => {
    const { repository, logger, run } = setup({ big: { statusCode: 413 } });

    await run(created);

    expect(logger.error).toHaveBeenCalled();
    expect(repository.remove).not.toHaveBeenCalled();
    expect(repository.recordFailure).not.toHaveBeenCalled();
  });

  it('skips a booking that no longer exists, and sends the test push without one', async () => {
    const missing = setup({ a: { statusCode: 201 } });
    vi.mocked(missing.repository.booking).mockResolvedValueOnce(null);
    expect(await missing.run(created)).toEqual({ status: 'no-booking' });
    expect(missing.sender.send).not.toHaveBeenCalled();

    const test = setup({ a: { statusCode: 201 } });
    await test.run({ userId: USER, kind: 'test' });
    expect(test.sender.send).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining('"tag":"test"'),
      expect.objectContaining({ TTL: 3600 }),
    );
  });
});

describe('alert pushes (Phase 10 M7)', () => {
  it('sends the alert text, opening the email overview, one tag per alert key', async () => {
    const alert = setup({ a: { statusCode: 201 } });

    await alert.run({
      userId: USER,
      kind: 'alert',
      alert: { key: 'bounce_rate', title: 'Bounce rate is high', body: '3 of 40 emails bounced.' },
    });

    const body = vi.mocked(alert.sender.send).mock.calls[0]?.[1] ?? '';
    expect(JSON.parse(body)).toEqual({
      title: 'Bounce rate is high',
      body: '3 of 40 emails bounced.',
      url: '/app/email',
      tag: 'alert-bounce_rate',
    });
  });
});

describe('push-cleanup', () => {
  it('removes expired and failing subscriptions', async () => {
    const { repository, run } = setup({});

    expect(await run({}, 'push-cleanup')).toEqual({ removed: 3 });
    expect(repository.cleanup).toHaveBeenCalledWith(NOW);
  });
});
