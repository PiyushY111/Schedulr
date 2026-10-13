import { describe, expect, it, vi } from 'vitest';

import { createPushSink } from '../sink';

const USER = '11111111-1111-4111-8111-111111111111';
const BOOKING = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';

describe('push sink (booking changes → push-send jobs)', () => {
  it('enqueues when the owner wants push for that kind (default: on)', async () => {
    const enqueue = vi.fn(() => Promise.resolve());
    const sink = createPushSink({
      enabled: true,
      channelsOf: () => Promise.resolve(null),
      enqueue,
    });

    await sink({ userId: USER, kind: 'created', bookingId: BOOKING });

    expect(enqueue).toHaveBeenCalledWith({ userId: USER, kind: 'created', bookingId: BOOKING });
  });

  it('enqueues nothing when push is off for that kind', async () => {
    const enqueue = vi.fn(() => Promise.resolve());
    const sink = createPushSink({
      enabled: true,
      channelsOf: () => Promise.resolve({ cancelled: { email: true, push: false } }),
      enqueue,
    });

    await sink({ userId: USER, kind: 'cancelled', bookingId: BOOKING });

    expect(enqueue).not.toHaveBeenCalled();
  });

  it('enqueues nothing without VAPID keys (push off for the install)', async () => {
    const enqueue = vi.fn(() => Promise.resolve());
    const channelsOf = vi.fn(() => Promise.resolve(null));
    const sink = createPushSink({ enabled: false, channelsOf, enqueue });

    await sink({ userId: USER, kind: 'created', bookingId: BOOKING });

    expect(enqueue).not.toHaveBeenCalled();
    expect(channelsOf).not.toHaveBeenCalled();
  });
});
