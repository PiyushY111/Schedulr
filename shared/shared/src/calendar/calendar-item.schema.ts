import { z } from 'zod';

import type { BookingLocationView } from '../booking/create-request';
import { ianaTimeZone } from '../schemas/common';

/** Phase 9 M7: the owner calendar (`GET /calendar`, blocks and quick toggles). */

const RFC_3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const instant = z.string().regex(RFC_3339, 'Use an ISO instant, like 2026-10-05T10:00:00Z');

const DAY_MS = 24 * 60 * 60 * 1000;
/** A month view with its leading and trailing weeks. */
export const MAX_CALENDAR_RANGE_DAYS = 42;
/** One block covers at most this long; longer time off is a vacation. */
export const MAX_BLOCK_DAYS = 14;
export const BLOCK_TITLE_MAX = 200;

const PARTS =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/;
const MINUTE_MS = 60_000;

/** Epoch ms of an RFC 3339 instant (already regex-checked); NaN when it does not parse. */
function instantMs(value: string): number {
  const match = PARTS.exec(value);
  if (match === null) return Number.NaN;
  const [, year, month, day, hour, minute, second, fraction = '0', zone, sign, offH, offM] = match;
  const utc = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
    Number(fraction.slice(0, 3).padEnd(3, '0')),
  );
  if (zone === 'Z') return utc;
  const offset = (Number(offH) * 60 + Number(offM)) * MINUTE_MS;
  return sign === '+' ? utc - offset : utc + offset;
}

const spanOf = ({ start, end }: { start: string; end: string }) =>
  instantMs(end) - instantMs(start);

/** `GET /calendar?from&to&tz`: UTC instants; `tz` is a display hint only (answers are UTC). */
export const calendarQuerySchema = z
  .strictObject({ from: instant, to: instant, tz: ianaTimeZone.optional() })
  .superRefine((query, ctx) => {
    const span = spanOf({ start: query.from, end: query.to });
    if (span <= 0) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'End after the start' });
    } else if (span > MAX_CALENDAR_RANGE_DAYS * DAY_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: `Ask for at most ${String(MAX_CALENDAR_RANGE_DAYS)} days`,
      });
    }
  });

export type CalendarQuery = z.infer<typeof calendarQuerySchema>;

/** `POST /calendar/blocks`: busy time on the destination Google calendar (decision D3). */
export const calendarBlockCreateSchema = z
  .strictObject({
    startUtc: instant,
    endUtc: instant,
    title: z
      .string()
      .trim()
      .max(BLOCK_TITLE_MAX, `Use at most ${String(BLOCK_TITLE_MAX)} characters`)
      .optional(),
  })
  .superRefine((block, ctx) => {
    const span = spanOf({ start: block.startUtc, end: block.endUtc });
    if (span <= 0) {
      ctx.addIssue({ code: 'custom', path: ['endUtc'], message: 'End after the start' });
    } else if (span > MAX_BLOCK_DAYS * DAY_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['endUtc'],
        message: `A block can last at most ${String(MAX_BLOCK_DAYS)} days`,
      });
    }
  });

export type CalendarBlockCreate = z.infer<typeof calendarBlockCreateSchema>;

/** Google event ids are base32hex (5–1024 characters). */
export const externalEventIdSchema = z.string().regex(/^[a-v0-9]{5,1024}$/);

export interface CalendarBookingItem {
  kind: 'booking';
  /** The public booking uid (links to the owner's booking drawer). */
  id: string;
  startUtc: string;
  endUtc: string;
  /** Event type and invitee: "Intro call · Sam Lee". */
  title: string;
  status: 'PENDING' | 'CONFIRMED';
  eventTypeColor: string;
  meetingUrl: string | null;
  location: BookingLocationView;
  /** Phase 9 M3: the Google event was moved or deleted outside the app. */
  needsAttention: 'moved' | 'deleted' | null;
}

/** Google busy time: never a title (Phase 5 stores busy time only). */
export interface CalendarBusyItem {
  kind: 'busy';
  id: string;
  startUtc: string;
  endUtc: string;
  isAllDay: boolean;
  calendarId: string;
  calendarName: string;
  calendarColor: string | null;
}

/** Time the owner blocked from the calendar; deletable by `externalEventId`. */
export interface CalendarBlockItem {
  kind: 'block';
  id: string;
  startUtc: string;
  endUtc: string;
  externalEventId: string;
}

/** An imported public holiday: an all-day, owner-local date. */
export interface CalendarHolidayItem {
  kind: 'holiday';
  date: string;
  name: string;
}

/** Owner-local dates, both inclusive. */
export interface CalendarVacationItem {
  kind: 'vacation';
  id: string;
  startDate: string;
  endDate: string;
  message: string | null;
}

/** A FOCUS_BLOCK rule on one day of the range. */
export interface CalendarFocusItem {
  kind: 'focus';
  ruleId: string;
  startUtc: string;
  endUtc: string;
  label: string | null;
}

export type CalendarItem =
  | CalendarBookingItem
  | CalendarBusyItem
  | CalendarBlockItem
  | CalendarHolidayItem
  | CalendarVacationItem
  | CalendarFocusItem;

export type CalendarItemKind = CalendarItem['kind'];

export interface CalendarSyncView {
  calendarId: string;
  name: string;
  status: 'OK' | 'RESYNCING' | 'ERROR';
  lastSyncedAt: string | null;
}

export interface CalendarMeta {
  /** `User.bookingsPausedAt` (decision D4). */
  pausedAt: string | null;
  /** Calendars that block time, so the UI can say "Synced 5 s ago" or show a problem. */
  calendars: CalendarSyncView[];
  /** The latest sync over those calendars. */
  lastSyncedAt: string | null;
  /** Blocks can be created (a destination calendar on a working connection). */
  canBlock: boolean;
}

export interface CalendarResponse {
  /** Sorted by start; all-day items (holidays, vacations) sort at the start of their date. */
  items: CalendarItem[];
  meta: CalendarMeta;
}

export interface CalendarBlockCreated {
  block: CalendarBlockItem;
  /** False when an earlier request with the same Idempotency-Key already created it. */
  created: boolean;
}

export interface QuickBlockResult {
  /** False on a no-op: already blocked, or nothing left of today's working hours. */
  created: boolean;
  /** `block-tomorrow`: the owner-local date closed. */
  date?: string;
  /** `block-rest-of-today`: the block written. */
  block?: CalendarBlockItem;
}

export interface PauseState {
  pausedAt: string | null;
}

export interface CalendarToday {
  /** The owner-local date. */
  date: string;
  timeZone: string;
  /** `User.bookingsPausedAt` (the dashboard's pause switch). */
  pausedAt: string | null;
  items: CalendarItem[];
  /** The next (or current) booking today, if any. */
  nextMeeting: (CalendarBookingItem & { joinable: boolean }) | null;
}
