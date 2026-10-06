import {
  eachLocalDate,
  focusIntervalOn,
  fromIsoUtc,
  localDayBounds,
  overlaps,
  parseLocalDate,
  startOfLocalDay,
  toIsoUtc,
} from '@scheduler/scheduling';
import type { IanaZone, Interval } from '@scheduler/scheduling';
import { resolveLocation } from '@scheduler/shared';
import type {
  CalendarBlockItem,
  CalendarBookingItem,
  CalendarBusyItem,
  CalendarFocusItem,
  CalendarHolidayItem,
  CalendarItem,
  CalendarVacationItem,
} from '@scheduler/shared';

import type {
  CalendarBookingRow,
  CalendarBusyRow,
  FocusRuleRow,
  OwnerCalendarRow,
} from './repository';

/** Phase 9 M7: rows → the owner calendar's items (pure; the service does the reading). */

export function bookingItem(row: CalendarBookingRow, hostName: string): CalendarBookingItem {
  const { kind, label, text, href } = resolveLocation(
    row.location.location,
    { inviteePhone: row.location.inviteePhone, hostName, meetingUrl: row.meetingUrl },
    'host',
  );
  return {
    kind: 'booking',
    id: row.uid,
    startUtc: toIsoUtc(row.start),
    endUtc: toIsoUtc(row.end),
    title: row.inviteeName === null ? row.title : `${row.title} · ${row.inviteeName}`,
    status: row.status,
    eventTypeColor: row.eventTypeColor,
    meetingUrl: row.meetingUrl,
    location: { kind, label, text, href },
    needsAttention:
      row.needsAttention === null
        ? null
        : row.needsAttention === 'GOOGLE_EVENT_DELETED'
          ? 'deleted'
          : 'moved',
  };
}

export const blockItem = (row: {
  externalEventId: string;
  blockId: string;
  start: number;
  end: number;
}): CalendarBlockItem => ({
  kind: 'block',
  id: row.blockId,
  startUtc: toIsoUtc(row.start),
  endUtc: toIsoUtc(row.end),
  externalEventId: row.externalEventId,
});

/** The calendar's own toggles (Phase 5 D3): show what blocks the booking page, nothing else. */
function blocksTime(row: CalendarBusyRow, calendar: OwnerCalendarRow): boolean {
  if (calendar.ignoreFree && row.transparency === 'transparent') return false;
  if (calendar.ignoreAllDay && row.isAllDay) return false;
  if (calendar.ignoreDeclined && row.selfResponse === 'declined') return false;
  return true;
}

/**
 * Google rows → `busy` and `block` items. Dedupe: our own booking events (tagged, or matching a
 * booking's event id) are already `booking` items, and blocks are `block` items, never `busy`.
 */
export function busyAndBlockItems(
  rows: readonly CalendarBusyRow[],
  calendars: readonly OwnerCalendarRow[],
  bookingEventIds: ReadonlySet<string>,
): (CalendarBusyItem | CalendarBlockItem)[] {
  const byId = new Map(calendars.map((calendar) => [calendar.id, calendar]));
  const seenBlocks = new Set<string>();
  const items: (CalendarBusyItem | CalendarBlockItem)[] = [];
  for (const row of rows) {
    if (row.blockId !== null) {
      if (seenBlocks.has(row.externalEventId)) continue;
      seenBlocks.add(row.externalEventId);
      items.push(blockItem({ ...row, blockId: row.blockId }));
      continue;
    }
    if (row.bookingId !== null || bookingEventIds.has(row.externalEventId)) continue;
    const calendar = byId.get(row.calendarId);
    if (calendar === undefined || !calendar.checkConflicts || !blocksTime(row, calendar)) continue;
    items.push({
      kind: 'busy',
      id: row.id,
      startUtc: toIsoUtc(row.start),
      endUtc: toIsoUtc(row.end),
      isAllDay: row.isAllDay,
      calendarId: calendar.id,
      calendarName: calendar.name,
      calendarColor: calendar.color,
    });
  }
  return items;
}

/** Each FOCUS_BLOCK rule on each owner-local date of `range` it touches. */
export function focusItems(
  rules: readonly FocusRuleRow[],
  range: Interval,
  zone: IanaZone,
): CalendarFocusItem[] {
  if (rules.length === 0) return [];
  const dates = eachLocalDate(range, zone);
  return rules.flatMap((rule) =>
    dates.flatMap((date) => {
      const interval = focusIntervalOn(rule, date, zone);
      if (interval === null || !overlaps(interval, range)) return [];
      return [
        {
          kind: 'focus' as const,
          ruleId: rule.id,
          startUtc: toIsoUtc(interval.start),
          endUtc: toIsoUtc(interval.end),
          label: rule.label,
        },
      ];
    }),
  );
}

/** Holidays whose (schedule-local) day touches `range`. */
export function holidayItems(
  holidays: readonly { date: string; name: string }[],
  range: Interval,
  zone: IanaZone,
): CalendarHolidayItem[] {
  return holidays
    .filter((holiday) => overlaps(localDayBounds(parseLocalDate(holiday.date), zone), range))
    .map((holiday) => ({ kind: 'holiday', date: holiday.date, name: holiday.name }));
}

export const vacationItem = (row: {
  id: string;
  startDate: string;
  endDate: string;
  message: string | null;
}): CalendarVacationItem => ({ kind: 'vacation', ...row });

/** Where an item starts, for sorting: all-day items at the start of their first local day. */
function startOf(item: CalendarItem, zone: IanaZone): number {
  switch (item.kind) {
    case 'holiday':
      return startOfLocalDay(parseLocalDate(item.date), zone);
    case 'vacation':
      return startOfLocalDay(parseLocalDate(item.startDate), zone);
    default:
      return fromIsoUtc(item.startUtc);
  }
}

/** Kinds that last all day come first on equal starts (they render in the all-day row). */
const ALL_DAY_FIRST: Record<CalendarItem['kind'], number> = {
  vacation: 0,
  holiday: 1,
  busy: 2,
  block: 3,
  focus: 4,
  booking: 5,
};

/** Sorted by start (stable: equal starts keep a fixed kind order). */
export function sortItems(items: readonly CalendarItem[], zone: IanaZone): CalendarItem[] {
  return items
    .map((item) => ({ item, start: startOf(item, zone) }))
    .sort((a, b) => a.start - b.start || ALL_DAY_FIRST[a.item.kind] - ALL_DAY_FIRST[b.item.kind])
    .map(({ item }) => item);
}
