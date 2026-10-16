import { fromIsoUtc, parseZone } from '@scheduler/scheduling/time';
import type { EpochMs } from '@scheduler/scheduling/time';

/** The data of a shared-availability snippet (Phase 11 M6). Every string is escaped on output. */
export interface SnippetEmail {
  eventTitle: string;
  durationMin: number;
  /** IANA zone the times are shown in (the owner's choice). */
  timeZone: string;
  /** The event's booking page ("see all times"). */
  eventUrl: string;
  /** 3–5 times, each with its own signed `/q/:token` link. */
  slots: readonly { startUtc: string; endUtc: string; url: string }[];
}

/** Locales tried in turn for a lettered abbreviation (`IST`, `EDT`, `CEST`, `BST`). */
const ABBREVIATION_LOCALES = ['en-US', 'en-GB', 'en-IN'] as const;
const GMT_OFFSET = /^(GMT|UTC)[+-]/;
/** Dates and times read the same in every recipient's mail client: one fixed locale. */
const LOCALE = 'en-GB';

/** ICU puts narrow no-break spaces in some formats; plain spaces survive every mail client. */
const tidy = (text: string) => text.replace(/[\u202f\u00a0]/g, ' ');

/** `IST`, `EDT`, `CEST`; `GMT+4` when no locale has a name for the zone at `instant`. */
export function zoneAbbreviation(timeZone: string, instant: EpochMs): string {
  const zone = parseZone(timeZone);
  const names = ABBREVIATION_LOCALES.map(
    (locale) =>
      new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: 'short' })
        .formatToParts(instant)
        .find((part) => part.type === 'timeZoneName')?.value ?? zone,
  );
  return names.find((name) => !GMT_OFFSET.test(name)) ?? names[0] ?? zone;
}

/** The parts of one time in `timeZone`: `Wed 14 Oct`, `10:30–11:00`, `IST`. */
export function slotParts(slot: { startUtc: string; endUtc: string }, timeZone: string) {
  const zone = parseZone(timeZone);
  const start = fromIsoUtc(slot.startUtc);
  const day = new Intl.DateTimeFormat(LOCALE, {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
  const clock = new Intl.DateTimeFormat(LOCALE, {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return {
    day: tidy(day.format(start)).replace(',', ''),
    time: `${tidy(clock.format(start))}–${tidy(clock.format(fromIsoUtc(slot.endUtc)))}`,
    zone: zoneAbbreviation(timeZone, start),
  };
}

/** `Wed 14 Oct · 10:30–11:00 IST`: a button's label. */
export function snippetSlotLabel(
  slot: { startUtc: string; endUtc: string },
  timeZone: string,
): string {
  const { day, time, zone } = slotParts(slot, timeZone);
  return `${day} · ${time} ${zone}`;
}

/** Only http(s) links go into a snippet (they are ours; anything else is a bug). */
export function assertHttpUrl(url: string): string {
  const { protocol } = new URL(url);
  if (protocol !== 'https:' && protocol !== 'http:')
    throw new Error(`A snippet link must use http(s), got ${protocol}`);
  return url;
}
