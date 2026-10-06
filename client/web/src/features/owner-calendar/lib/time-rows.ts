import { formatMinute } from '@scheduler/shared';

import { addDays, MINUTE_MS, offsetAt, startOfLocalDay } from '../../../lib/time.ts';
import type { IanaZone, LocalDate } from '../../../lib/time.ts';

/** The grid's resolution. */
export const CELL_MINUTES = 15;
export const CELL_MS = CELL_MINUTES * MINUTE_MS;
const MINUTES_PER_DAY = 1440;

/** One 15-minute row: a wall-clock minute, and which occurrence of it (a fall-back hour repeats). */
export interface TimeRow {
  key: string;
  minute: number;
  /** The second pass through a repeated wall-clock time (DST fall-back). */
  repeat: boolean;
}

/** One date's column: the instant of each row (null where the day skips it: spring-forward). */
export interface DayColumn {
  date: LocalDate;
  start: number;
  end: number;
  cells: (number | null)[];
}

export interface TimeGridModel {
  rows: TimeRow[];
  columns: DayColumn[];
}

/** Minutes since local midnight on the wall clock at `instant`. */
function wallMinute(instant: number, zone: IanaZone): number {
  const local = instant + offsetAt(zone, instant) * MINUTE_MS;
  const minutes = Math.floor(local / MINUTE_MS) % MINUTES_PER_DAY;
  return minutes < 0 ? minutes + MINUTES_PER_DAY : minutes;
}

/**
 * Rows for a set of dates, built from real instants through the time module: a 23-hour day has
 * no rows for the skipped hour (its cells are null) and a 25-hour day repeats one hour, so every
 * column stays aligned by local wall time.
 */
export function buildTimeGrid(dates: readonly LocalDate[], zone: IanaZone): TimeGridModel {
  const perDate = dates.map((date) => {
    const start = startOfLocalDay(date, zone);
    const end = startOfLocalDay(addDays(date, 1), zone);
    const seen = new Map<number, number>();
    const byKey = new Map<string, number>();
    for (let instant = start; instant < end; instant += CELL_MS) {
      const minute = wallMinute(instant, zone);
      const occurrence = seen.get(minute) ?? 0;
      seen.set(minute, occurrence + 1);
      byKey.set(`${String(minute)}:${String(occurrence)}`, instant);
    }
    return { date, start, end, byKey };
  });

  const keys = new Map<string, TimeRow>();
  for (const { byKey } of perDate) {
    for (const key of byKey.keys()) {
      if (keys.has(key)) continue;
      const [minute = 0, occurrence = 0] = key.split(':').map(Number);
      keys.set(key, { key, minute, repeat: occurrence > 0 });
    }
  }
  const rows = [...keys.values()].sort(
    (a, b) => a.minute - b.minute || Number(a.repeat) - Number(b.repeat),
  );
  const columns = perDate.map(({ date, start, end, byKey }) => ({
    date,
    start,
    end,
    cells: rows.map((row) => byKey.get(row.key) ?? null),
  }));
  return { rows, columns };
}

/** The row an instant falls in (the last real cell at or before it), or -1 before the day. */
export function rowAt(column: DayColumn, instant: number): number {
  let found = -1;
  column.cells.forEach((cell, index) => {
    if (cell !== null && cell <= instant) found = index;
  });
  return found;
}

/** Rows `[top, bottom)` an interval covers in a column, clipped to the day; null if outside. */
export function rowSpan(
  column: DayColumn,
  start: number,
  end: number,
): { top: number; bottom: number } | null {
  const from = Math.max(start, column.start);
  const to = Math.min(end, column.end);
  if (from >= to) return null;
  const top = Math.max(rowAt(column, from), 0);
  const after = column.cells.findIndex((cell) => cell !== null && cell >= to);
  const bottom = after === -1 ? column.cells.length : after;
  return { top, bottom: Math.max(bottom, top + 1) };
}

export function rowLabel(row: TimeRow, hour12: boolean): string {
  const label = formatMinute(row.minute, hour12 ? 'H12' : 'H24');
  return row.repeat ? `${label} (again)` : label;
}
