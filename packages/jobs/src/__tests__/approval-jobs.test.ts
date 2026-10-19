import { describe, expect, it, vi } from 'vitest';

import { bookingEventPayloadSchemas } from '../booking-events';
import { QueueName } from '../names';
import { JobPayloadError, parseJobPayload } from '../payloads';
import {
  approvalExpireJobId,
  cancelApprovalExpiry,
  scheduleApprovalExpiry,
} from '../producers/approvals';

const BOOKING = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const ATTENDEE = '44444444-4444-4444-8444-444444444444';
const HOST = '11111111-1111-4111-8111-111111111111';
const NOW = Date.UTC(2026, 9, 14, 12);
const HOUR_MS = 3_600_000;

function fakeQueue() {
  return {
    name: QueueName.MAINTENANCE,
    add: vi.fn(() => Promise.resolve({})),
    remove: vi.fn(() => Promise.resolve(1)),
  };
}

describe('approval expiry jobs (Phase 12 M2)', () => {
  it('validates the payloads', () => {
    expect(
      parseJobPayload(QueueName.MAINTENANCE, 'approval-expire', { bookingId: BOOKING }),
    ).toEqual({ bookingId: BOOKING });
    expect(parseJobPayload(QueueName.MAINTENANCE, 'approval-sweep', {})).toEqual({});
    expect(() => parseJobPayload(QueueName.MAINTENANCE, 'approval-expire', {})).toThrow(
      JobPayloadError,
    );
  });

  it('keys the job by the attendee for a group request, else by the booking', () => {
    expect(approvalExpireJobId({ bookingId: BOOKING })).toBe(`approval-expire_${BOOKING}`);
    expect(approvalExpireJobId({ bookingId: BOOKING, attendeeId: ATTENDEE })).toBe(
      `approval-expire_${ATTENDEE}`,
    );
  });

  it('replaces any earlier job and delays the new one until the expiry', async () => {
    const queue = fakeQueue();

    await scheduleApprovalExpiry(queue, { bookingId: BOOKING }, NOW + 24 * HOUR_MS, NOW);

    expect(queue.remove).toHaveBeenCalledWith(`approval-expire_${BOOKING}`);
    expect(queue.add).toHaveBeenCalledWith(
      'approval-expire',
      { bookingId: BOOKING },
      expect.objectContaining({ jobId: `approval-expire_${BOOKING}`, delay: 24 * HOUR_MS }),
    );
  });

  it('runs at once when the expiry already passed', async () => {
    const queue = fakeQueue();

    await scheduleApprovalExpiry(queue, { bookingId: BOOKING, attendeeId: ATTENDEE }, NOW - 1, NOW);

    expect(queue.add).toHaveBeenCalledWith(
      'approval-expire',
      { bookingId: BOOKING, attendeeId: ATTENDEE },
      expect.objectContaining({ delay: 0 }),
    );
  });

  it('drops the job when the request is decided', async () => {
    const queue = fakeQueue();

    await cancelApprovalExpiry(queue, { bookingId: BOOKING });

    expect(queue.remove).toHaveBeenCalledWith(`approval-expire_${BOOKING}`);
  });

  it('describes requests and declines as domain events', () => {
    const base = { bookingId: BOOKING, hostId: HOST, version: 1 };

    expect(
      bookingEventPayloadSchemas['booking.requested'].safeParse({
        ...base,
        approve: 'v1.a.b.c',
        decline: 'v1.d.e.f',
        expiresAt: NOW,
      }).success,
    ).toBe(true);
    expect(
      bookingEventPayloadSchemas['booking.declined'].safeParse({ ...base, reason: 'LATER' })
        .success,
    ).toBe(false);
  });
});
