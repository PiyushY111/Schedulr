import { describe, expect, it, vi } from 'vitest';

import { QueueName } from '../names';
import { JobPayloadError, parseJobPayload } from '../payloads';
import { enqueueHoldExpire, holdExpireJobId } from '../producers/holds';

const HOLD = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const OWNER = '6f1c0d1e-4b8a-4c51-9f0e-3f3c2a1b0c9d';

describe('durable hold jobs (Phase 11 M1)', () => {
  it('hold-expire names the hold and its owner; purge-slot-holds an age in days', () => {
    expect(
      parseJobPayload(QueueName.MAINTENANCE, 'hold-expire', { holdId: HOLD, ownerId: OWNER }),
    ).toEqual({ holdId: HOLD, ownerId: OWNER });
    expect(
      parseJobPayload(QueueName.MAINTENANCE, 'purge-slot-holds', { olderThanDays: 30 }),
    ).toEqual({ olderThanDays: 30 });
    expect(() => parseJobPayload(QueueName.MAINTENANCE, 'hold-expire', { holdId: HOLD })).toThrow(
      JobPayloadError,
    );
    expect(() =>
      parseJobPayload(QueueName.MAINTENANCE, 'purge-slot-holds', { olderThanDays: 0 }),
    ).toThrow(JobPayloadError);
  });

  it('retire-one-offs takes no payload (Phase 11 M3)', () => {
    expect(parseJobPayload(QueueName.MAINTENANCE, 'retire-one-offs', {})).toEqual({});
    expect(() => parseJobPayload(QueueName.MAINTENANCE, 'retire-one-offs', { all: true })).toThrow(
      JobPayloadError,
    );
  });

  it('uses one job per hold, with no ":" (BullMQ refuses it in custom ids)', () => {
    expect(holdExpireJobId(HOLD)).toBe(`hold-expire_${HOLD}`);
    expect(holdExpireJobId(HOLD)).not.toContain(':');
  });

  it('delays the job until the hold expires', async () => {
    const add = vi.fn().mockResolvedValue({ id: holdExpireJobId(HOLD) });
    const now = Date.UTC(2026, 9, 14, 12);

    await enqueueHoldExpire(
      { name: QueueName.MAINTENANCE, add },
      { holdId: HOLD, ownerId: OWNER },
      { expiresAt: now + 60_000, now },
    );

    expect(add).toHaveBeenCalledWith(
      'hold-expire',
      { holdId: HOLD, ownerId: OWNER },
      expect.objectContaining({
        jobId: `hold-expire_${HOLD}`,
        delay: 60_000,
        removeOnComplete: true,
      }),
    );
  });

  it('runs at once for a hold already past its expiry', async () => {
    const add = vi.fn().mockResolvedValue({});
    const now = Date.UTC(2026, 9, 14, 12);

    await enqueueHoldExpire(
      { name: QueueName.MAINTENANCE, add },
      { holdId: HOLD, ownerId: OWNER },
      { expiresAt: now - 1, now },
    );

    expect(add).toHaveBeenCalledWith(
      'hold-expire',
      expect.anything(),
      expect.objectContaining({ delay: 0 }),
    );
  });
});
