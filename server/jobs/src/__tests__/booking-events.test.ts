import { describe, expect, it } from 'vitest';

import { bookingEventPayloadSchemas, bookingJobIds, isBookingEventType } from '../booking-events';
import { parseJobPayload } from '../payloads';

const BOOKING = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const HOST = '11111111-1111-4111-8111-111111111111';

describe('booking domain events', () => {
  it('knows its event types', () => {
    expect(isBookingEventType('booking.created')).toBe(true);
    expect(isBookingEventType('user.created')).toBe(false);
  });

  it('validates payloads, with optional encrypted links on create and reschedule', () => {
    expect(
      bookingEventPayloadSchemas['booking.created'].parse({
        bookingId: BOOKING,
        hostId: HOST,
        version: 1,
        links: { manage: 'v1.a.b.c', ics: 'v1.d.e.f' },
      }),
    ).toMatchObject({ version: 1 });
    expect(
      bookingEventPayloadSchemas['booking.cancelled'].safeParse({
        bookingId: BOOKING,
        hostId: HOST,
        version: 2,
      }).success,
    ).toBe(false);
    expect(
      bookingEventPayloadSchemas['booking.rescheduled'].safeParse({
        bookingId: BOOKING,
        hostId: HOST,
        version: 2,
        previousBookingId: HOST,
      }).success,
    ).toBe(true);
  });
});

describe('booking side-effect jobs', () => {
  const email = {
    bookingId: BOOKING,
    version: 2,
    kind: 'rescheduled' as const,
    audience: 'guest' as const,
    to: 'kim@example.com',
  };

  it('parses a booking email job', () => {
    expect(parseJobPayload('email', 'booking-email', email)).toEqual(email);
    expect(() => parseJobPayload('email', 'booking-email', { ...email, to: 'nope' })).toThrow();
  });

  it('gives deterministic, colon-free job ids per version and recipient', () => {
    const id = bookingJobIds.email(email);

    expect(id).toBe(`mail_rescheduled_guest_${BOOKING}_v2_kim-example.com`);
    expect(bookingJobIds.email({ ...email, audience: 'invitee' })).toBe(
      `mail_rescheduled_invitee_${BOOKING}_v2_`,
    );
    expect(id).not.toContain(':');
    expect(bookingJobIds.invalidate(HOST, BOOKING)).toBe(`inv_${HOST}_${BOOKING}`);
  });

  it('parses the relay and the new maintenance jobs', () => {
    expect(parseJobPayload('domain-events', 'relay', {})).toEqual({});
    expect(parseJobPayload('maintenance', 'availability-invalidate', { hostId: HOST })).toEqual({
      hostId: HOST,
    });
    expect(parseJobPayload('maintenance', 'purge-domain-events', { olderThanDays: 7 })).toEqual({
      olderThanDays: 7,
    });
  });
});
