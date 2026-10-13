import { describe, expect, it, vi } from 'vitest';

import { QueueName } from '../names';
import { parseJobPayload } from '../payloads';
import { enqueueFollowUp, reminderJobOptions } from '../producers/reminders';

const BOOKING_ID = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const payload = { bookingId: BOOKING_ID, endUtcMs: 1_791_000_000_000 };

function fakeQueue(state?: string) {
  const job =
    state === undefined
      ? undefined
      : {
          getState: vi.fn().mockResolvedValue(state),
          remove: vi.fn().mockResolvedValue(undefined),
        };
  return {
    job,
    queue: {
      name: QueueName.REMINDERS,
      add: vi.fn().mockResolvedValue({}),
      getJob: vi.fn().mockResolvedValue(job),
    },
  };
}

describe('send-follow-up (Phase 10 M3)', () => {
  it('carries the booking and the meeting end it was planned for', () => {
    expect(parseJobPayload(QueueName.REMINDERS, 'send-follow-up', payload)).toEqual(payload);
    expect(() =>
      parseJobPayload(QueueName.REMINDERS, 'send-follow-up', { bookingId: 'nope', endUtcMs: 1 }),
    ).toThrow();
  });

  it('adds a delayed job under its deterministic id', async () => {
    const { queue } = fakeQueue();

    await enqueueFollowUp(queue, 'fu_x', payload, 60_000);

    expect(queue.add).toHaveBeenCalledWith('send-follow-up', payload, {
      ...reminderJobOptions,
      jobId: 'fu_x',
      delay: 60_000,
    });
  });

  it('is a no-op while one is pending, and replaces a finished one', async () => {
    const pending = fakeQueue('delayed');
    await enqueueFollowUp(pending.queue, 'fu_x', payload, 0);
    expect(pending.queue.add).not.toHaveBeenCalled();

    const failed = fakeQueue('failed');
    await enqueueFollowUp(failed.queue, 'fu_x', payload, 0);
    expect(failed.job?.remove).toHaveBeenCalled();
    expect(failed.queue.add).toHaveBeenCalled();
  });
});
