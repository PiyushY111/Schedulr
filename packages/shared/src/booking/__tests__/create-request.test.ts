import { describe, expect, it } from 'vitest';

import {
  bookingRequestSchemaFor,
  idempotencyKeySchema,
  rescheduleRequestSchemaFor,
} from '../create-request';

const EVENT = {
  questions: [],
  allowGuests: false,
  maxGuests: 0,
  durations: [30, 60],
  locationCount: 2,
};
const valid = {
  startUtc: '2026-10-05T10:00:00Z',
  durationMin: 30,
  timeZone: 'Asia/Kolkata',
  form: { name: 'Sam', email: 'Sam@Example.com' },
};

describe('bookingRequestSchemaFor', () => {
  it('accepts a booking and normalises the invitee form', () => {
    const parsed = bookingRequestSchemaFor(EVENT).parse(valid);

    expect(parsed).toMatchObject({
      locationIndex: 0,
      form: { email: 'sam@example.com', guests: [] },
    });
  });

  it.each([
    ['a duration the event does not offer', { durationMin: 45 }, 'durationMin'],
    ['an unknown zone', { timeZone: 'Mars/Base' }, 'timeZone'],
    ['a start without a zone', { startUtc: '2026-10-05T10:00:00' }, 'startUtc'],
    ['a location the event does not have', { locationIndex: 2 }, 'locationIndex'],
    ['a phone number that is not E.164', { inviteePhone: '12345' }, 'inviteePhone'],
    ['a hold id that is not a UUID', { holdId: 'x' }, 'holdId'],
    ['an unknown field', { eventTypeId: 'e1' }, ''],
  ])('refuses %s', (_name, patch, path) => {
    const result = bookingRequestSchemaFor(EVENT).safeParse({ ...valid, ...patch });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path.join('.')).toBe(path);
  });

  it('validates the form with the event questions', () => {
    const result = bookingRequestSchemaFor(EVENT).safeParse({
      ...valid,
      form: { name: '', email: 'x' },
    });

    expect(result.error?.issues.map((issue) => issue.path.join('.'))).toEqual([
      'form.name',
      'form.email',
    ]);
  });
});

describe('rescheduleRequestSchemaFor', () => {
  it('takes a new start, zone and optional duration only', () => {
    const schema = rescheduleRequestSchemaFor({ durations: [30] });

    expect(schema.parse({ startUtc: '2026-10-06T10:00:00Z', timeZone: 'UTC' })).toEqual({
      startUtc: '2026-10-06T10:00:00Z',
      timeZone: 'UTC',
    });
    expect(
      schema.safeParse({ startUtc: '2026-10-06T10:00:00Z', timeZone: 'UTC', form: {} }).success,
    ).toBe(false);
  });
});

describe('idempotencyKeySchema', () => {
  it.each(['0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10', 'a'.repeat(16), 'A_b-9'.repeat(25)])(
    'accepts %s',
    (key) => {
      expect(idempotencyKeySchema.safeParse(key).success).toBe(true);
    },
  );

  it.each([undefined, '', 'short', 'a'.repeat(129), 'has space here!!', 'ümlaut-key-1234567'])(
    'refuses %s',
    (key) => {
      expect(idempotencyKeySchema.safeParse(key).success).toBe(false);
    },
  );
});
