import { describe, expect, it } from 'vitest';

import { fromIsoUtc } from '../../time/format';
import { parseZone } from '../../time/zone';
import { icsLocalDateTime, icsUtcDateTime, rruleOf, zoneTransitions } from '../rrule';

const NEW_YORK = parseZone('America/New_York');
const KOLKATA = parseZone('Asia/Kolkata');

describe('rruleOf', () => {
  it('writes a weekly count rule', () => {
    expect(rruleOf({ freq: 'WEEKLY', count: 6 })).toBe('FREQ=WEEKLY;INTERVAL=1;COUNT=6');
  });

  it('writes biweekly as an interval of two weeks', () => {
    expect(rruleOf({ freq: 'BIWEEKLY', count: 4 })).toBe('FREQ=WEEKLY;INTERVAL=2;COUNT=4');
  });

  it('ends at UNTIL (in UTC) instead of a count once later dates were cancelled', () => {
    expect(rruleOf({ freq: 'WEEKLY', count: 6, until: fromIsoUtc('2026-11-02T15:00:00Z') })).toBe(
      'FREQ=WEEKLY;INTERVAL=1;UNTIL=20261102T150000Z',
    );
  });
});

describe('ics date-times', () => {
  it('writes the local wall time of an instant in the zone', () => {
    expect(icsLocalDateTime(fromIsoUtc('2026-11-02T15:00:00Z'), NEW_YORK)).toBe('20261102T100000');
  });

  it('writes UTC with a Z', () => {
    expect(icsUtcDateTime(fromIsoUtc('2026-11-02T15:00:00.500Z'))).toBe('20261102T150000Z');
  });
});

describe('zoneTransitions', () => {
  it('finds the offset changes in a range, to the minute', () => {
    const changes = zoneTransitions(
      NEW_YORK,
      fromIsoUtc('2026-01-01T00:00:00Z'),
      fromIsoUtc('2027-01-01T00:00:00Z'),
    );

    expect(changes).toEqual([
      { at: fromIsoUtc('2026-03-08T07:00:00Z'), offsetBefore: -300, offsetAfter: -240 },
      { at: fromIsoUtc('2026-11-01T06:00:00Z'), offsetBefore: -240, offsetAfter: -300 },
    ]);
  });

  it('finds none in a zone without DST', () => {
    expect(
      zoneTransitions(
        KOLKATA,
        fromIsoUtc('2026-01-01T00:00:00Z'),
        fromIsoUtc('2028-01-01T00:00:00Z'),
      ),
    ).toEqual([]);
  });
});
