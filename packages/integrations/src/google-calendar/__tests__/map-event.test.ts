import { describe, expect, it } from 'vitest';

import { fromIsoUtc, parseZone } from '@scheduler/scheduling';

import { mapEvent } from '../map-event';
import { googleEventSchema } from '../schemas';

import { fixture } from './fixtures';

const LONDON = parseZone('Europe/London');
const map = (name: string, zone = LONDON) => mapEvent(googleEventSchema.parse(fixture(name)), zone);
const at = fromIsoUtc;

describe('mapEvent', () => {
  it.each([
    [
      'event-timed',
      {
        externalEventId: 'timed1',
        start: at('2026-10-05T09:00:00Z'),
        end: at('2026-10-05T10:00:00Z'),
        transparency: 'opaque',
        isAllDay: false,
        selfResponse: null,
        bookingId: null,
        blockId: null,
      },
    ],
    [
      'event-transparent',
      {
        externalEventId: 'free1',
        start: at('2026-10-05T14:00:00Z'),
        end: at('2026-10-05T15:00:00Z'),
        transparency: 'transparent',
        isAllDay: false,
        selfResponse: null,
        bookingId: null,
        blockId: null,
      },
    ],
    [
      'event-declined',
      {
        externalEventId: 'declined1',
        start: at('2026-10-05T16:00:00Z'),
        end: at('2026-10-05T16:30:00Z'),
        transparency: 'opaque',
        isAllDay: false,
        selfResponse: 'declined',
        bookingId: null,
        blockId: null,
      },
    ],
    [
      'event-ooo',
      {
        externalEventId: 'ooo1',
        start: at('2026-10-05T23:00:00Z'),
        end: at('2026-10-06T23:00:00Z'),
        transparency: 'opaque',
        isAllDay: false,
        selfResponse: null,
        bookingId: null,
        blockId: null,
      },
    ],
    [
      'event-own-booking',
      {
        externalEventId: 'sch0b1c8a1e3f7e4c1a9b7a2a4f8f7b9c10',
        start: at('2026-10-05T12:00:00Z'),
        end: at('2026-10-05T12:30:00Z'),
        transparency: 'opaque',
        isAllDay: false,
        selfResponse: null,
        bookingId: '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10',
        blockId: null,
      },
    ],
  ])('maps %s', (name, expected) => {
    expect(map(name)).toEqual(expected);
  });

  it.each(['event-cancelled', 'event-working-location', 'event-bad-range'])('drops %s', (name) => {
    expect(map(name)).toBeNull();
  });

  it('turns an all-day London event on the spring-forward day into a 23-hour block', () => {
    expect(map('event-all-day-london-dst')).toMatchObject({
      start: at('2026-03-29T00:00:00Z'), // GMT midnight
      end: at('2026-03-29T23:00:00Z'), // BST midnight (end date is exclusive)
      isAllDay: true,
    });
  });

  it('keeps a three-day all-day event as one block over three local days', () => {
    expect(map('event-multi-day', parseZone('Asia/Kolkata'))).toMatchObject({
      start: at('2026-10-04T18:30:00Z'),
      end: at('2026-10-07T18:30:00Z'),
      isAllDay: true,
    });
  });

  it("uses the event's own zone for all-day dates when it has one", () => {
    const event = googleEventSchema.parse({
      ...(fixture('event-multi-day') as object),
      start: { date: '2026-10-05', timeZone: 'America/New_York' },
      end: { date: '2026-10-06' },
    });

    expect(mapEvent(event, LONDON)).toMatchObject({
      start: at('2026-10-05T04:00:00Z'),
      end: at('2026-10-06T04:00:00Z'),
    });
  });

  it('recognises time the owner blocked from the calendar (schedulerBlock tag)', () => {
    expect(map('event-own-block')).toEqual({
      externalEventId: 'blk4e2a9c7d1b3f4a5e8c6d9f0a1b2c3d4e',
      start: at('2026-10-05T14:00:00Z'),
      end: at('2026-10-05T15:00:00Z'),
      transparency: 'opaque',
      isAllDay: false,
      selfResponse: null,
      bookingId: null,
      blockId: '4e2a9c7d-1b3f-4a5e-8c6d-9f0a1b2c3d4e',
    });
  });

  it('ignores a block id without the schedulerBlock tag, or one that is not a uuid', () => {
    const base = fixture('event-own-block') as { extendedProperties: object };
    const untagged = googleEventSchema.parse({
      ...base,
      extendedProperties: { private: { schedulerBlockId: '4e2a9c7d-1b3f-4a5e-8c6d-9f0a1b2c3d4e' } },
    });
    const garbled = googleEventSchema.parse({
      ...base,
      extendedProperties: { private: { schedulerBlock: 'true', schedulerBlockId: 'nope' } },
    });

    expect(mapEvent(untagged, LONDON)?.blockId).toBeNull();
    expect(mapEvent(garbled, LONDON)?.blockId).toBeNull();
  });

  it('drops an event without usable times', () => {
    expect(mapEvent(googleEventSchema.parse({ id: 'x', status: 'confirmed' }), LONDON)).toBeNull();
  });
});
