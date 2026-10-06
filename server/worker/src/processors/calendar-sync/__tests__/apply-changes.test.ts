import { describe, expect, it } from 'vitest';

import type { ExternalBusyEvent, ExternalEventChange } from '@scheduler/integrations';
import { fromIsoUtc } from '@scheduler/scheduling';

import { planChanges } from '../apply-changes';

/** Phase 9 M2: a page of Google's delta → busy-block writes and booking drift checks. */
const at = fromIsoUtc;
const WINDOW = { start: at('2026-10-03T00:00:00Z'), end: at('2027-01-02T00:00:00Z') };

const busy = (id: string, overrides: Partial<ExternalBusyEvent> = {}): ExternalBusyEvent => ({
  externalEventId: id,
  start: at('2026-10-05T10:00:00Z'),
  end: at('2026-10-05T11:00:00Z'),
  transparency: 'opaque',
  isAllDay: false,
  selfResponse: null,
  bookingId: null,
  blockId: null,
  ...overrides,
});

const upsert = (
  event: ExternalBusyEvent,
  bookingVersion: number | null = null,
): ExternalEventChange => ({ type: 'upsert', event, bookingVersion });

describe('planChanges', () => {
  it('upserts events in the sync window and deletes removed ones', () => {
    const plan = planChanges(
      [upsert(busy('new')), { type: 'removed', externalEventId: 'gone' }],
      WINDOW,
    );

    expect(plan.upserts.map((event) => event.externalEventId)).toEqual(['new']);
    expect(plan.deletes).toEqual(['gone']);
  });

  it('deletes an event that moved out of the window instead of keeping a stale block', () => {
    const farAway = busy('later', {
      start: at('2027-03-01T10:00:00Z'),
      end: at('2027-03-01T11:00:00Z'),
    });

    const plan = planChanges([upsert(farAway)], WINDOW);

    expect(plan.upserts).toEqual([]);
    expect(plan.deletes).toEqual(['later']);
  });

  it('keeps an event that only reaches into the window', () => {
    const overnight = busy('edge', {
      start: at('2026-10-02T22:00:00Z'),
      end: at('2026-10-03T02:00:00Z'),
    });

    expect(planChanges([upsert(overnight)], WINDOW).upserts).toHaveLength(1);
  });

  it('stores transparent, declined and all-day events like the full import (filters apply at read time)', () => {
    const plan = planChanges(
      [
        upsert(busy('free', { transparency: 'transparent' })),
        upsert(busy('no', { selfResponse: 'declined' })),
        upsert(busy('day', { isAllDay: true })),
      ],
      WINDOW,
    );

    expect(plan.upserts.map((event) => event.externalEventId)).toEqual(['free', 'no', 'day']);
  });

  it('lets the last change to an event win when Google repeats it in one page', () => {
    const plan = planChanges(
      [
        upsert(busy('twice')),
        { type: 'removed', externalEventId: 'twice' },
        upsert(busy('back')),
        { type: 'removed', externalEventId: 'back' },
        upsert(
          busy('back', { start: at('2026-10-06T10:00:00Z'), end: at('2026-10-06T11:00:00Z') }),
        ),
      ],
      WINDOW,
    );

    expect(plan.deletes).toEqual(['twice']);
    expect(plan.upserts).toEqual([
      expect.objectContaining({ externalEventId: 'back', start: at('2026-10-06T10:00:00Z') }),
    ]);
  });

  it('asks for a drift check on our own events and on every removal', () => {
    const ours = busy('sch1', { bookingId: '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10' });

    const plan = planChanges(
      [upsert(ours, 2), upsert(busy('theirs')), { type: 'removed', externalEventId: 'sch2' }],
      WINDOW,
    );

    expect(plan.drift).toEqual([
      {
        externalEventId: 'sch1',
        observed: { kind: 'present', start: ours.start, end: ours.end, bookingVersion: 2 },
      },
      { externalEventId: 'sch2', observed: { kind: 'gone' } },
    ]);
  });
});
