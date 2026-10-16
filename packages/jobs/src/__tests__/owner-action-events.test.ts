import { describe, expect, it } from 'vitest';

import {
  bookingEmailSchema,
  bookingEventPayloadSchemas,
  bookingJobIds,
  isBookingEventType,
} from '../booking-events';

const BOOKING = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';
const HOST = '11111111-1111-4111-8111-111111111111';
const base = { bookingId: BOOKING, hostId: HOST, version: 2 };

describe('Phase 10 M3 domain events', () => {
  it('a cancellation may carry a reschedule request (encrypted link, optional note)', () => {
    const schema = bookingEventPayloadSchemas['booking.cancelled'];

    expect(
      schema.safeParse({
        ...base,
        cancelledBy: 'owner',
        rescheduleRequest: { link: 'v1.iv.ct.tag', message: 'Sorry!' },
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({ ...base, cancelledBy: 'owner', rescheduleRequest: { message: 'x' } })
        .success,
    ).toBe(false);
  });

  it('knows location updates and no-show marks', () => {
    expect(isBookingEventType('booking.location-updated')).toBe(true);
    expect(isBookingEventType('booking.no-show')).toBe(true);
    expect(
      bookingEventPayloadSchemas['booking.location-updated'].safeParse({ ...base, notify: true })
        .success,
    ).toBe(true);
    expect(
      bookingEventPayloadSchemas['booking.no-show'].safeParse({
        ...base,
        attendeeEmail: 'sam@example.test',
        noShow: true,
      }).success,
    ).toBe(true);
  });
});

describe('Phase 10 M3 booking emails', () => {
  const email = {
    bookingId: BOOKING,
    version: 2,
    audience: 'invitee' as const,
    to: 'sam@example.test',
  };

  it('accepts the new kinds, a reschedule link and a note', () => {
    expect(
      bookingEmailSchema.safeParse({
        ...email,
        kind: 'reschedule-requested',
        links: { reschedule: 'v1.iv.ct.tag' },
        message: 'Sorry!',
      }).success,
    ).toBe(true);
    expect(bookingEmailSchema.safeParse({ ...email, kind: 'details-updated' }).success).toBe(true);
  });

  it('gives each resend its own job id', () => {
    const first = bookingJobIds.email({ ...email, kind: 'confirmation', resend: 1 });
    const second = bookingJobIds.email({ ...email, kind: 'confirmation', resend: 2 });
    const original = bookingJobIds.email({ ...email, kind: 'confirmation' });

    expect(new Set([first, second, original]).size).toBe(3);
    expect(first).not.toContain(':');
  });
});
