import type { BookingConfirmation } from '@scheduler/shared';

/** `20261009T050000Z`, the compact UTC form calendar templates want. */
const compact = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d+/, '');

const placeOf = ({ location }: BookingConfirmation) => location.href ?? location.text;

const detailsOf = (booking: BookingConfirmation) =>
  booking.manageUrl ? `Reschedule or cancel: ${booking.manageUrl}` : '';

/** "Add to Google Calendar" (template link; every part encoded). */
export function googleCalendarUrl(booking: BookingConfirmation): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: booking.title,
    dates: `${compact(booking.startUtc)}/${compact(booking.endUtc)}`,
    details: detailsOf(booking),
    location: placeOf(booking),
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** "Add to Outlook" (Outlook on the web compose deep link). */
export function outlookCalendarUrl(booking: BookingConfirmation): string {
  const params = new URLSearchParams({
    path: '/calendar/action/compose',
    rru: 'addevent',
    subject: booking.title,
    startdt: booking.startUtc,
    enddt: booking.endUtc,
    body: detailsOf(booking),
    location: placeOf(booking),
  });
  return `https://outlook.live.com/calendar/0/action/compose?${params.toString()}`;
}

/** Only `http(s)` links are ever rendered as links (a stored `javascript:` stays text). */
export function safeHttpUrl(value: string | null): string | undefined {
  if (value === null) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The owner's redirect after booking (https only), with the booking's basics appended so the
 * landing page can greet the invitee. The email is left out: it would end up in their logs.
 */
export function redirectTarget(
  redirectUrl: string | null,
  booking: BookingConfirmation,
  inviteeName: string,
): string | undefined {
  if (redirectUrl === null) return undefined;
  try {
    const url = new URL(redirectUrl);
    if (url.protocol !== 'https:') return undefined;
    url.searchParams.set('booking_uid', booking.uid);
    url.searchParams.set('start_time', booking.startUtc);
    url.searchParams.set('end_time', booking.endUtc);
    url.searchParams.set('invitee_name', inviteeName);
    return url.toString();
  } catch {
    return undefined;
  }
}
