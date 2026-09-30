import { describe, expect, it } from 'vitest';

import { applyNoticeAndWindow, windowBounds } from '../stages/apply-notice-and-window';

import { at, date, isoSpans, NY, span, UTC } from './helpers';

const DAY = [span('2026-10-05T09:00:00Z', '2026-10-05T17:00:00Z')];
const WIDE = span('2026-10-01T00:00:00Z', '2026-12-01T00:00:00Z');
const INDEFINITE = { type: 'indefinite' } as const;

describe('applyNoticeAndWindow', () => {
  it('starts availability after the minimum notice (the grid is aligned later)', () => {
    const result = applyNoticeAndWindow(
      DAY,
      at('2026-10-05T10:07:00Z'),
      120,
      INDEFINITE,
      UTC,
      WIDE,
    );

    expect(isoSpans(result)).toEqual([['2026-10-05T12:07:00Z', '2026-10-05T17:00:00Z']]);
  });

  it('clips to the requested range when the booking window reaches past it', () => {
    const range = span('2026-10-05T10:00:00Z', '2026-10-05T12:00:00Z');
    const window = { type: 'range', start: date('2026-10-01'), end: date('2026-10-31') } as const;

    const result = applyNoticeAndWindow(DAY, at('2026-10-01T00:00:00Z'), 0, window, UTC, range);

    expect(isoSpans(result)).toEqual([['2026-10-05T10:00:00Z', '2026-10-05T12:00:00Z']]);
  });

  it('with an indefinite window only the requested range clips', () => {
    const range = span('2026-10-05T00:00:00Z', '2026-10-05T15:00:00Z');

    const result = applyNoticeAndWindow(DAY, at('2026-10-01T00:00:00Z'), 0, INDEFINITE, UTC, range);

    expect(isoSpans(result)).toEqual([['2026-10-05T09:00:00Z', '2026-10-05T15:00:00Z']]);
  });

  it('is empty when the booking window ended before the requested range', () => {
    const window = { type: 'range', start: date('2026-09-01'), end: date('2026-09-30') } as const;

    expect(applyNoticeAndWindow(DAY, at('2026-09-01T00:00:00Z'), 0, window, UTC, WIDE)).toEqual([]);
  });

  it('is empty when the notice reaches past the range', () => {
    expect(
      applyNoticeAndWindow(DAY, at('2026-10-05T16:00:00Z'), 120, INDEFINITE, UTC, WIDE),
    ).toEqual([]);
  });
});

describe('windowBounds', () => {
  // Monday 2026-10-05, 10:00 in New York.
  const now = at('2026-10-05T14:00:00Z');

  it('rolling 14 days runs through the 14th local day after today', () => {
    const bounds = windowBounds(now, { type: 'rolling', days: 14, businessDaysOnly: false }, NY);

    expect(bounds.end).toBe(at('2026-10-20T04:00:00Z'));
  });

  it('rolling 14 business days skips weekends', () => {
    const bounds = windowBounds(now, { type: 'rolling', days: 14, businessDaysOnly: true }, NY);

    expect(bounds.end).toBe(at('2026-10-24T04:00:00Z'));
  });

  it('a date range starts and ends at local midnights (end date inclusive)', () => {
    const bounds = windowBounds(
      now,
      { type: 'range', start: date('2026-10-10'), end: date('2026-10-12') },
      NY,
    );

    expect(bounds).toEqual({ start: at('2026-10-10T04:00:00Z'), end: at('2026-10-13T04:00:00Z') });
  });

  it('indefinite has no end', () => {
    expect(windowBounds(now, INDEFINITE, NY)).toEqual({ start: -Infinity, end: Infinity });
  });
});
