import { describe, expect, it } from 'vitest';

import { parseZone } from '../../../../lib/time.ts';
import { rangeOf, shiftDate, visibleDates } from '../range.ts';
import { buildTimeGrid, rowSpan } from '../time-rows.ts';

const NEW_YORK = parseZone('America/New_York');

describe('visibleDates', () => {
  it('starts the week on Monday or Sunday as the owner prefers', () => {
    // Wednesday 10 March 2027.
    expect(visibleDates('week', '2027-03-10', 'MONDAY')).toEqual([
      '2027-03-08',
      '2027-03-09',
      '2027-03-10',
      '2027-03-11',
      '2027-03-12',
      '2027-03-13',
      '2027-03-14',
    ]);
    expect(visibleDates('week', '2027-03-10', 'SUNDAY')[0]).toBe('2027-03-07');
  });

  it('pads a month to whole weeks', () => {
    const dates = visibleDates('month', '2027-03-10', 'MONDAY');

    expect(dates[0]).toBe('2027-03-01'); // a Monday
    expect(dates.at(-1)).toBe('2027-04-04');
    expect(dates.length % 7).toBe(0);
  });

  it('moves by a day, a week or to the 1st of the next month', () => {
    expect(shiftDate('day', '2027-03-10', 1)).toBe('2027-03-11');
    expect(shiftDate('week', '2027-03-10', -1)).toBe('2027-03-03');
    expect(shiftDate('month', '2027-01-31', 1)).toBe('2027-02-01');
  });
});

describe('the New York DST week (spring forward Sunday 14 March 2027)', () => {
  const dates = visibleDates('week', '2027-03-10', 'MONDAY');

  it('asks the API for exactly that week, local midnight to local midnight', () => {
    expect(rangeOf(dates, NEW_YORK)).toEqual({
      from: '2027-03-08T05:00:00Z', // EST
      to: '2027-03-15T04:00:00Z', // EDT
    });
  });

  it('has one 23-hour day: its 02:00–02:45 cells do not exist', () => {
    const grid = buildTimeGrid(dates, NEW_YORK);
    const hours = grid.columns.map(
      (column) => column.cells.filter((cell) => cell !== null).length / 4,
    );

    expect(hours).toEqual([24, 24, 24, 24, 24, 24, 23]);
    expect(grid.rows).toHaveLength(96);
    const twoAm = grid.rows.findIndex((row) => row.minute === 120);
    expect(grid.columns[6]?.cells[twoAm]).toBeNull();
    expect(grid.columns[5]?.cells[twoAm]).not.toBeNull();
  });

  it('places a 10:00–10:30 item at the same rows before and after the change', () => {
    const grid = buildTimeGrid(dates, NEW_YORK);
    const saturday = grid.columns[5];
    const sunday = grid.columns[6];
    if (!saturday || !sunday) throw new Error('week');

    const before = rowSpan(saturday, Date.UTC(2027, 2, 13, 15), Date.UTC(2027, 2, 13, 15, 30));
    const after = rowSpan(sunday, Date.UTC(2027, 2, 14, 14), Date.UTC(2027, 2, 14, 14, 30));

    expect(before).toEqual({ top: 40, bottom: 42 });
    expect(after).toEqual(before);
  });
});

describe('the fall-back day (Sunday 7 November 2027)', () => {
  it('repeats the 01:00 hour as extra rows', () => {
    const grid = buildTimeGrid(visibleDates('day', '2027-11-07', 'MONDAY'), NEW_YORK);

    expect(grid.rows).toHaveLength(100);
    expect(grid.rows.filter((row) => row.repeat).map((row) => row.minute)).toEqual([
      60, 75, 90, 105,
    ]);
  });
});
