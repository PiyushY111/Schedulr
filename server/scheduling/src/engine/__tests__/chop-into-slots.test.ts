import { describe, expect, it } from 'vitest';

import { localDayBounds, localRangeToUtc, toIsoUtc } from '../../time';
import { chopIntoSlots } from '../stages/chop-into-slots';

import { date, NY, span, starts, UTC } from './helpers';

describe('chopIntoSlots', () => {
  it('aligns starts to the step grid from local midnight (D3)', () => {
    const slots = chopIntoSlots(
      [span('2026-10-05T09:10:00Z', '2026-10-05T12:00:00Z')],
      30,
      30,
      UTC,
    );

    expect(starts(slots)).toEqual(
      ['09:30', '10:00', '10:30', '11:00', '11:30'].map((t) => `2026-10-05T${t}:00Z`),
    );
    expect(slots.every((s) => s.end - s.start === 30 * 60_000)).toBe(true);
  });

  it('lets a 60-minute meeting start every 15 minutes, always inside availability', () => {
    const slots = chopIntoSlots(
      [span('2026-10-05T09:00:00Z', '2026-10-05T11:00:00Z')],
      60,
      15,
      UTC,
    );

    expect(starts(slots)).toEqual(
      ['09:00', '09:15', '09:30', '09:45', '10:00'].map((t) => `2026-10-05T${t}:00Z`),
    );
  });

  it('gives both 01:00s on the fall-back day, each once', () => {
    const avail = localRangeToUtc(date('2026-11-01'), 0, 180, NY);

    const slots = chopIntoSlots(avail ? [avail] : [], 30, 30, NY);

    expect(slots).toHaveLength(8);
    expect(new Set(starts(slots)).size).toBe(8);
    expect(starts(slots)).toEqual(starts([...slots].sort((a, b) => a.start - b.start)));
  });

  it('starts nothing in the spring-forward gap', () => {
    const slots = chopIntoSlots([localDayBounds(date('2026-03-08'), NY)], 30, 30, NY);
    const localHours = slots.map((s) =>
      Number(
        new Intl.DateTimeFormat('en-US', {
          hour: 'numeric',
          hourCycle: 'h23',
          timeZone: NY,
        }).format(s.start),
      ),
    );

    expect(slots).toHaveLength(46);
    expect(localHours).not.toContain(2);
    expect(toIsoUtc(slots[4]?.start ?? 0)).toBe('2026-03-08T07:00:00Z'); // 03:00 EDT follows 01:30 EST
  });

  it('keeps no slot that would run past the end of availability', () => {
    expect(
      chopIntoSlots([span('2026-10-05T09:00:00Z', '2026-10-05T09:20:00Z')], 30, 15, UTC),
    ).toEqual([]);
  });
});
