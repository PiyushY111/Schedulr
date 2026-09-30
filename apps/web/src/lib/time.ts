/**
 * Browser-safe time helpers from `@scheduler/scheduling/time` (Luxon stays behind that package).
 * The `/time` subpath keeps the engine and its Zod schemas out of the web bundle.
 * The web app only formats and navigates dates; it never computes slots.
 */
export {
  addDays,
  detectBrowserZone,
  formatDayHeading,
  formatSlotTime,
  fromIsoUtc,
  isValidZone,
  listZones,
  localDateOf,
  offsetAt,
  parseLocalDate,
  parseZone,
  startOfLocalWeek,
  toIsoUtc,
  zoneOffsetLabel,
} from '@scheduler/scheduling/time';
export type { IanaZone, LocalDate, ZoneOption } from '@scheduler/scheduling/time';
