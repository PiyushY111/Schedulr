import { addDays } from '@scheduler/shared';
import type { LocationKind } from '@scheduler/shared';

import { now } from '../../../lib/clock.ts';
import { offsetAt, zoneOffsetLabel } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { longDate, shiftMonth } from '../../availability/lib/calendar.ts';

/** How an invitee reads each meeting place before booking (details come after). */
const LOCATION_LABELS: Readonly<Partial<Record<string, string>>> = {
  in_person: 'In person',
  phone_host_calls: 'Phone call',
  phone_invitee_calls: 'Phone call',
  custom_link: 'Web conference',
  google_meet: 'Google Meet',
  ask_invitee: 'You choose the place',
} satisfies Record<LocationKind, string>;

/** Distinct labels, in order: two phone kinds read as one "Phone call". */
export function locationLabels(kinds: readonly string[]): string[] {
  const labels = kinds.map((kind) => LOCATION_LABELS[kind] ?? 'To be confirmed');
  return [...new Set(labels)];
}

/** One label per location, numbered where two read the same ("In person (option 2)"). */
export function locationChoiceLabels(kinds: readonly string[]): string[] {
  const labels = kinds.map((kind) => locationLabels([kind])[0] ?? kind);
  return labels.map((label, index) =>
    labels.filter((other) => other === label).length > 1
      ? `${label} (option ${String(index + 1)})`
      : label,
  );
}

/** `30 min`, `30 or 60 min`, `15, 30 or 60 min`. */
export function durationsLabel(durations: readonly number[]): string {
  const values = durations.map(String);
  const last = values.pop();
  if (last === undefined) return '';
  return values.length === 0 ? `${last} min` : `${values.join(', ')} or ${last} min`;
}

/** First and last date of a `YYYY-MM` month: one slots request (≤ 31 days, under the cap). */
export function monthRange(month: string): { from: string; to: string } {
  return { from: `${month}-01`, to: addDays(`${shiftMonth(month, 1)}-01`, -1) };
}

/** `Asia/Kolkata (GMT+05:30)`, at the current instant. */
export const zoneWithOffset = (zone: IanaZone): string =>
  `${zone} (${zoneOffsetLabel(offsetAt(zone, now()))})`;

/** `Friday, October 9` for the slot list heading. */
export const dayHeading = (date: string, locale: string): string =>
  longDate(date, locale).replace(/,? \d{4}$/, '');

export function browserLocale(): string {
  return typeof navigator === 'undefined' ? 'en-US' : navigator.language || 'en-US';
}

/** Whether the locale writes times as 1–12 with AM/PM. */
export function localeUsesHour12(locale: string): boolean {
  const cycle = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hourCycle;
  return cycle === 'h11' || cycle === 'h12';
}

interface WeekInfoLocale extends Intl.Locale {
  getWeekInfo?: () => { firstDay: number };
  weekInfo?: { firstDay: number };
}

/** Sunday for `en-US`, Monday for most of the world; Sunday if the runtime cannot tell. */
export function localeWeekStart(locale: string): 'MONDAY' | 'SUNDAY' {
  try {
    const info = new Intl.Locale(locale) as WeekInfoLocale;
    const firstDay = info.getWeekInfo?.().firstDay ?? info.weekInfo?.firstDay;
    return firstDay === 1 ? 'MONDAY' : 'SUNDAY';
  } catch {
    return 'SUNDAY';
  }
}
