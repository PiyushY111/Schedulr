import type { Interval } from '../../intervals';
import { fromIsoUtc, parseLocalDate, parseZone, toIsoUtc } from '../../time';
import type { EpochMs } from '../../time';
import type { Slot } from '../types';

export const at = (iso: string): EpochMs => fromIsoUtc(iso);
export const span = (start: string, end: string): Interval => ({ start: at(start), end: at(end) });
export const isoSpans = (list: readonly Interval[]): [string, string][] =>
  list.map((i) => [toIsoUtc(i.start), toIsoUtc(i.end)]);
export const starts = (slots: readonly Slot[]): string[] => slots.map((s) => toIsoUtc(s.start));
export const date = parseLocalDate;

export const NY = parseZone('America/New_York');
export const UTC = parseZone('UTC');
export const SYDNEY = parseZone('Australia/Sydney');
export const KOLKATA = parseZone('Asia/Kolkata');

export const WEEKDAYS_9_TO_5 = ([1, 2, 3, 4, 5] as const).map((weekday) => ({
  weekday,
  startMinute: 540,
  endMinute: 1020,
}));
