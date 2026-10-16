import type { BookingPushKind } from '@scheduler/jobs';
import { formatSlotTime, parseZone, toIsoUtc } from '@scheduler/scheduling/time';
import type { EpochMs } from '@scheduler/scheduling/time';

/** What the service worker shows; nothing else leaves the server (minimal PII: name + time). */
export interface PushPayload {
  title: string;
  body: string;
  /** Same-origin path the notification opens. */
  url: string;
  /** A newer push with the same tag replaces the shown one. */
  tag: string;
}

export interface PushBooking {
  uid: string;
  title: string;
  start: EpochMs;
  end: EpochMs;
  inviteeName: string;
}

export interface PushReader {
  timeZone: string;
  timeFormat: 'H12' | 'H24';
}

/** Push services take 4 KB of encrypted payload; stay well under (Phase 10 M4). */
export const MAX_PUSH_BYTES = 3072;

const TITLES: Record<BookingPushKind, string> = {
  created: 'New booking',
  rescheduled: 'Rescheduled',
  cancelled: 'Cancelled',
};

const bytes = (payload: PushPayload) => new TextEncoder().encode(JSON.stringify(payload)).length;
const tidy = (text: string) => text.replace(/[\u202f\u00a0]/g, ' ');
const ellipsis = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`;

/** `Tue, 6 Oct, 10:00–10:30` in the reader's zone. */
function whenOf(booking: PushBooking, { timeZone, timeFormat }: PushReader): string {
  const zone = parseZone(timeZone);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).formatToParts(booking.start);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? '';
  const hour12 = timeFormat === 'H12';
  const clock = (instant: EpochMs) =>
    tidy(formatSlotTime(toIsoUtc(instant), zone, hour12, 'en-GB')).toUpperCase();
  return `${part('weekday')}, ${part('day')} ${part('month')}, ${clock(booking.start)}–${clock(booking.end)}`;
}

/** Shortens title and body until the JSON fits {@link MAX_PUSH_BYTES}. */
function fit(payload: PushPayload): PushPayload {
  if (bytes(payload) <= MAX_PUSH_BYTES) return payload;
  let next = { ...payload, title: ellipsis(payload.title, 100) };
  for (
    let max = next.body.length;
    bytes(next) > MAX_PUSH_BYTES && max > 1;
    max = Math.floor(max * 0.8)
  ) {
    next = { ...next, body: ellipsis(payload.body, max) };
  }
  return next;
}

export function bookingPushPayload(
  kind: BookingPushKind,
  booking: PushBooking,
  reader: PushReader,
): PushPayload {
  return fit({
    title: `${TITLES[kind]}: ${booking.inviteeName}`,
    body: `${booking.title} · ${whenOf(booking, reader)}`,
    url: `/app/bookings?booking=${encodeURIComponent(booking.uid)}`,
    tag: `booking-${booking.uid}`,
  });
}

export const testPushPayload = (): PushPayload => ({
  title: 'Test notification',
  body: 'Browser notifications are on.',
  url: '/app/settings/notifications',
  tag: 'test',
});

/** Phase 10 M7: a delivery alert; a newer push about the same problem replaces it. */
export const alertPushPayload = (alert: {
  key: string;
  title: string;
  body: string;
}): PushPayload =>
  fit({ title: alert.title, body: alert.body, url: '/app/email', tag: `alert-${alert.key}` });

/** RFC 8030 `Topic`: at most 32 base64url characters; a UUID's hex digits are exactly that. */
export const topicOf = (bookingId: string): string => bookingId.replaceAll('-', '').slice(0, 32);
