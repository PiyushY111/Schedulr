import { addDays, parseLocalDate, resolveWallTime, toIsoUtc } from './time.ts';
import type { IanaZone } from './time.ts';

const minutesOf = (time: string) => {
  const [hours = '0', minutes = '0'] = time.split(':');
  return Number(hours) * 60 + Number(minutes);
};

/**
 * A day (`YYYY-MM-DD`) and wall-clock time (`HH:mm`) in `zone` as an ISO instant: the earlier of
 * a repeated hour, the jump of a skipped one; 24:00 is the next day's midnight.
 */
export function wallTimeToIso(day: string, time: string, zone: IanaZone): string {
  const minute = minutesOf(time);
  const [date, wall] =
    minute >= 1440 ? [addDays(parseLocalDate(day), 1), 0] : [parseLocalDate(day), minute];
  const resolved = resolveWallTime(date, wall, zone);
  switch (resolved.kind) {
    case 'exact':
      return toIsoUtc(resolved.instant);
    case 'ambiguous':
      return toIsoUtc(resolved.earlier);
    case 'gap':
      return toIsoUtc(resolved.transition);
  }
}
