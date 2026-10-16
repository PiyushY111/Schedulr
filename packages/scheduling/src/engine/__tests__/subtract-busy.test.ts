import { describe, expect, it } from 'vitest';

import { subtractBusy } from '../stages/subtract-busy';

import { isoSpans, span } from './helpers';

const DAY = [span('2026-10-05T09:00:00Z', '2026-10-05T17:00:00Z')];

describe('subtractBusy', () => {
  it('splits availability around a busy hour', () => {
    const result = subtractBusy(DAY, [span('2026-10-05T11:00:00Z', '2026-10-05T12:00:00Z')], 0, 0);

    expect(isoSpans(result)).toEqual([
      ['2026-10-05T09:00:00Z', '2026-10-05T11:00:00Z'],
      ['2026-10-05T12:00:00Z', '2026-10-05T17:00:00Z'],
    ]);
  });

  it('widens busy time by the new meeting’s buffers (D7): after before it, before after it', () => {
    const result = subtractBusy(
      DAY,
      [span('2026-10-05T11:00:00Z', '2026-10-05T12:00:00Z')],
      15,
      10,
    );

    expect(isoSpans(result)).toEqual([
      ['2026-10-05T09:00:00Z', '2026-10-05T10:50:00Z'],
      ['2026-10-05T12:15:00Z', '2026-10-05T17:00:00Z'],
    ]);
  });

  it('leaves no zero-length pieces when busy time touches the edges', () => {
    const result = subtractBusy(
      DAY,
      [
        span('2026-10-05T08:00:00Z', '2026-10-05T09:00:00Z'),
        span('2026-10-05T16:00:00Z', '2026-10-05T17:00:00Z'),
      ],
      0,
      0,
    );

    expect(isoSpans(result)).toEqual([['2026-10-05T09:00:00Z', '2026-10-05T16:00:00Z']]);
  });
});
