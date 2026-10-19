import { describe, expect, it, vi } from 'vitest';

import { QueueName } from '../names';
import { JobPayloadError, parseJobPayload } from '../payloads';
import {
  cancelWaitlistExpiry,
  enqueueWaitlistJoined,
  enqueueWaitlistOffer,
  scheduleWaitlistExpiry,
} from '../producers/waitlist';

const EVENT = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const ENTRY = '44444444-4444-4444-8444-444444444444';
const NOW = Date.UTC(2026, 9, 14, 12);
const START = Date.UTC(2026, 9, 15, 9);

function fakeQueue() {
  return {
    name: QueueName.MAINTENANCE,
    add: vi.fn((_name: string, _data: unknown, _opts?: unknown) => Promise.resolve({})),
    remove: vi.fn((_jobId: string) => Promise.resolve(1)),
  };
}

describe('waitlist jobs (Phase 13 M6)', () => {
  it('validates the payloads', () => {
    expect(
      parseJobPayload(QueueName.MAINTENANCE, 'waitlist-offer', {
        eventTypeId: EVENT,
        slotStartUtc: START,
      }),
    ).toEqual({ eventTypeId: EVENT, slotStartUtc: START });
    expect(parseJobPayload(QueueName.MAINTENANCE, 'waitlist-sweep', {})).toEqual({});
    expect(() =>
      parseJobPayload(QueueName.MAINTENANCE, 'waitlist-expire', { entryId: 'nope' }),
    ).toThrow(JobPayloadError);
  });

  it('coalesces offers of one freed time into one job', async () => {
    const queue = fakeQueue();

    await enqueueWaitlistOffer(queue, { eventTypeId: EVENT, slotStartUtc: START }, NOW);

    expect(queue.add).toHaveBeenCalledWith(
      'waitlist-offer',
      { eventTypeId: EVENT, slotStartUtc: START },
      expect.objectContaining({ jobId: `waitlist-offer_${EVENT}_${String(START)}`, delay: 2000 }),
    );
  });

  it('gives the owner’s "offer now" its own job, at once', async () => {
    const queue = fakeQueue();

    await enqueueWaitlistOffer(
      queue,
      { eventTypeId: EVENT, slotStartUtc: START, entryId: ENTRY },
      NOW,
    );

    expect(queue.add).toHaveBeenCalledWith(
      'waitlist-offer',
      expect.objectContaining({ entryId: ENTRY }),
      expect.objectContaining({ jobId: `waitlist-offer_${ENTRY}_m${String(NOW)}`, delay: 0 }),
    );
  });

  it('replaces an offer’s expiry job, and drops it once claimed', async () => {
    const queue = fakeQueue();

    await scheduleWaitlistExpiry(queue, ENTRY, NOW + 30 * 60_000, NOW);
    await cancelWaitlistExpiry(queue, ENTRY);

    expect(queue.remove).toHaveBeenNthCalledWith(1, `waitlist-expire_${ENTRY}`);
    expect(queue.add).toHaveBeenCalledWith(
      'waitlist-expire',
      { entryId: ENTRY },
      expect.objectContaining({ jobId: `waitlist-expire_${ENTRY}`, delay: 30 * 60_000 }),
    );
    expect(queue.remove).toHaveBeenCalledTimes(2);
  });

  it('sends one "joined" email per entry', async () => {
    const queue = fakeQueue();

    await enqueueWaitlistJoined(queue, { entryId: ENTRY, leave: 'cipher' });

    expect(queue.add).toHaveBeenCalledWith(
      'waitlist-joined',
      { entryId: ENTRY, leave: 'cipher' },
      expect.objectContaining({ jobId: `waitlist-joined_${ENTRY}` }),
    );
  });
});
