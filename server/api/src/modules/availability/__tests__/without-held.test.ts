import { describe, expect, it } from 'vitest';

import { fromIsoUtc } from '@scheduler/scheduling';

import { withoutHeld } from '../service';

const slot = (start: string, end: string) => ({ start, end });
const RESULT = {
  timeZone: 'UTC',
  duration: 30,
  days: [
    {
      date: '2026-10-05',
      slots: [
        slot('2026-10-05T10:00:00Z', '2026-10-05T10:30:00Z'),
        slot('2026-10-05T10:30:00Z', '2026-10-05T11:00:00Z'),
      ],
    },
    { date: '2026-10-06', slots: [slot('2026-10-06T10:00:00Z', '2026-10-06T10:30:00Z')] },
  ],
};
const held = (start: string, end: string) => ({ start: fromIsoUtc(start), end: fromIsoUtc(end) });

describe('withoutHeld', () => {
  it('removes overlapping slots, keeps touching ones, and drops days left empty', () => {
    const result = withoutHeld(RESULT, [
      held('2026-10-05T10:00:00Z', '2026-10-05T10:30:00Z'),
      held('2026-10-06T10:15:00Z', '2026-10-06T10:45:00Z'),
    ]);

    expect(result.days).toEqual([
      { date: '2026-10-05', slots: [slot('2026-10-05T10:30:00Z', '2026-10-05T11:00:00Z')] },
    ]);
  });

  it('returns the result unchanged without holds', () => {
    expect(withoutHeld(RESULT, [])).toBe(RESULT);
  });
});
