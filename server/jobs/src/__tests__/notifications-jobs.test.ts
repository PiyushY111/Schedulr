import { describe, expect, it, vi } from 'vitest';

import { PROVIDER_BACKOFF } from '../calendar';
import { QueueName, WORKER_QUEUE_NAMES } from '../names';
import { parseJobPayload } from '../payloads';
import { enqueuePush, pushJobIds } from '../producers/notifications';

const USER = '11111111-1111-4111-8111-111111111111';
const BOOKING = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';

describe('notifications queue (Phase 10 M4)', () => {
  it('is consumed by the worker', () => {
    expect(QueueName.NOTIFICATIONS).toBe('notifications');
    expect(WORKER_QUEUE_NAMES).toContain('notifications');
  });

  it('push-send names the owner, the kind and (for bookings) the booking', () => {
    expect(
      parseJobPayload(QueueName.NOTIFICATIONS, 'push-send', {
        userId: USER,
        kind: 'created',
        bookingId: BOOKING,
      }),
    ).toEqual({ userId: USER, kind: 'created', bookingId: BOOKING });
    expect(
      parseJobPayload(QueueName.NOTIFICATIONS, 'push-send', { userId: USER, kind: 'test' }),
    ).toEqual({ userId: USER, kind: 'test' });
    expect(() =>
      parseJobPayload(QueueName.NOTIFICATIONS, 'push-send', { userId: USER, kind: 'created' }),
    ).toThrow();
    expect(parseJobPayload(QueueName.NOTIFICATIONS, 'push-cleanup', {})).toEqual({});
  });

  it('dedupes a booking push by kind and booking; test pushes are never deduped', async () => {
    const queue = {
      name: QueueName.NOTIFICATIONS,
      add: vi.fn((_name: string, _data: unknown, _opts?: object) => Promise.resolve({})),
    };

    await enqueuePush(queue, { userId: USER, kind: 'cancelled', bookingId: BOOKING });
    await enqueuePush(queue, { userId: USER, kind: 'test' });

    expect(queue.add).toHaveBeenNthCalledWith(
      1,
      'push-send',
      { userId: USER, kind: 'cancelled', bookingId: BOOKING },
      expect.objectContaining({
        jobId: pushJobIds.booking('cancelled', BOOKING),
        backoff: { type: PROVIDER_BACKOFF, delay: 2000 },
      }),
    );
    expect(queue.add.mock.calls[1]?.[2]).not.toHaveProperty('jobId');
    expect(pushJobIds.booking('cancelled', BOOKING)).not.toContain(':');
  });
});

describe('alert pushes and the stats rollup (Phase 10 M7)', () => {
  it('an alert push carries its key and text, and needs no booking', () => {
    const payload = {
      userId: USER,
      kind: 'alert',
      alert: { key: 'bounce_rate', title: 'Bounce rate is high', body: '3 of 40 emails bounced.' },
    };

    expect(parseJobPayload(QueueName.NOTIFICATIONS, 'push-send', payload)).toEqual(payload);
    expect(() =>
      parseJobPayload(QueueName.NOTIFICATIONS, 'push-send', { userId: USER, kind: 'alert' }),
    ).toThrow();
  });

  it('the rollup is a maintenance job without data', () => {
    expect(parseJobPayload(QueueName.MAINTENANCE, 'email-stats-rollup', {})).toEqual({});
  });

  it('the body retention is a maintenance job without data (Phase 10 M8)', () => {
    expect(parseJobPayload(QueueName.MAINTENANCE, 'email-body-retention', {})).toEqual({});
  });
});
