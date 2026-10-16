import { describe, expect, it } from 'vitest';

import type { BookingListItem } from '@scheduler/shared';

import { parseZone } from '../../../lib/time.ts';
import { groupByDay, uniqueByUid } from '../lib.ts';

const row = (uid: string, startUtc: string) => ({ uid, startUtc }) as BookingListItem;

describe('owner bookings helpers', () => {
  it('keeps the first copy of a row that appears on two pages', () => {
    const pages = [
      [row('a', 'x'), row('b', 'x')],
      [row('b', 'x'), row('c', 'x')],
    ];

    expect(uniqueByUid(pages).map((booking) => booking.uid)).toEqual(['a', 'b', 'c']);
  });

  it('groups by the date in the owner zone, not UTC', () => {
    // 20:00Z on the 9th is already the 10th in Kolkata (UTC+05:30).
    const groups = groupByDay(
      [row('a', '2026-10-09T10:00:00Z'), row('b', '2026-10-09T20:00:00Z')],
      parseZone('Asia/Kolkata'),
    );

    expect(groups.map((group) => [group.date, group.bookings.map((b) => b.uid)])).toEqual([
      ['2026-10-09', ['a']],
      ['2026-10-10', ['b']],
    ]);
  });
});
