import { describe, expect, it } from 'vitest';

import { layoutEvents } from '../layout-events.ts';

const H = 60 * 60_000;
const span = (id: string, startHour: number, endHour: number) => ({
  id,
  start: startHour * H,
  end: endHour * H,
});

const table = (items: ReturnType<typeof span>[]) =>
  Object.fromEntries([...layoutEvents(items)].map(([id, p]) => [id, [p.column, p.columns]]));

describe('layoutEvents', () => {
  it('gives a lone item the whole width', () => {
    expect(table([span('a', 9, 10)])).toEqual({ a: [0, 1] });
  });

  it('puts two overlapping items side by side', () => {
    expect(table([span('a', 9, 11), span('b', 10, 12)])).toEqual({ a: [0, 2], b: [1, 2] });
  });

  it('packs three mutual overlaps into three columns', () => {
    expect(table([span('a', 9, 12), span('b', 9.5, 11), span('c', 10, 10.5)])).toEqual({
      a: [0, 3],
      b: [1, 3],
      c: [2, 3],
    });
  });

  it('reuses a freed column inside a group (nested overlaps)', () => {
    // a spans the group; b ends before d starts, so d takes b's column.
    expect(
      table([span('a', 9, 13), span('b', 9, 10), span('c', 9.5, 11), span('d', 10, 12)]),
    ).toEqual({ a: [0, 3], b: [1, 3], c: [2, 3], d: [1, 3] });
  });

  it('does not treat touching items as overlapping', () => {
    expect(table([span('a', 9, 10), span('b', 10, 11)])).toEqual({ a: [0, 1], b: [0, 1] });
  });

  it('lays out separate groups independently', () => {
    expect(table([span('a', 9, 10), span('b', 9, 10), span('c', 14, 15)])).toEqual({
      a: [0, 2],
      b: [1, 2],
      c: [0, 1],
    });
  });
});
