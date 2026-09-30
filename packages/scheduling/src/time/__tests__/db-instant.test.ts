import { describe, expect, it } from 'vitest';

import { fromDbInstant, toDbInstant } from '../db-instant';

describe('db instants', () => {
  it('round-trips epoch milliseconds through Date', () => {
    const instant = Date.UTC(2026, 9, 5, 9, 30);

    expect(toDbInstant(instant).toISOString()).toBe('2026-10-05T09:30:00.000Z');
    expect(fromDbInstant(toDbInstant(instant))).toBe(instant);
  });
});
