/** An item on a day column, in epoch ms. */
export interface Span {
  id: string;
  start: number;
  end: number;
}

/** Where an item sits inside its overlap group: column `column` of `columns` equal columns. */
export interface Placement {
  column: number;
  columns: number;
}

/**
 * Side-by-side layout for overlapping items (greedy column packing, like Google Calendar):
 * items are taken by start (longer first on ties), each goes into the first column that is free
 * at its start, and every item of a connected overlap group shares the group's column count.
 * Touching items (`a.end === b.start`) do not overlap.
 */
export function layoutEvents(items: readonly Span[]): Map<string, Placement> {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const placed = new Map<string, Placement>();
  let group: { id: string; column: number }[] = [];
  let columnEnds: number[] = [];
  let groupEnd = Number.NEGATIVE_INFINITY;

  const closeGroup = () => {
    for (const { id, column } of group) placed.set(id, { column, columns: columnEnds.length });
    group = [];
    columnEnds = [];
  };

  for (const item of sorted) {
    if (item.start >= groupEnd) closeGroup();
    const free = columnEnds.findIndex((end) => end <= item.start);
    const column = free === -1 ? columnEnds.length : free;
    columnEnds[column] = item.end;
    group.push({ id: item.id, column });
    groupEnd = Math.max(groupEnd, item.end);
  }
  closeGroup();
  return placed;
}
