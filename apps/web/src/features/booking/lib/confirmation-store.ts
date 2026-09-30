import type { BookingConfirmation } from '@scheduler/shared';

/** What the confirmation page shows: the 201 body plus a little context from the form. */
export interface ConfirmedBooking {
  confirmation: BookingConfirmation;
  hostName: string;
  /** The host's zone, shown next to the invitee's when they differ. */
  hostZone: string | null;
  rescheduled: boolean;
  /** The 12/24-hour choice made while booking. */
  hour12: boolean;
}

const keyOf = (uid: string) => `booking-confirmation:${uid}`;

/** Kept for this tab only, so a reload of the confirmation page still shows the details. */
export function saveConfirmation(booking: ConfirmedBooking): void {
  try {
    window.sessionStorage.setItem(keyOf(booking.confirmation.uid), JSON.stringify(booking));
  } catch {
    // Without storage the page still renders from router state.
  }
}

const isConfirmedBooking = (value: unknown): value is ConfirmedBooking => {
  const candidate = value as ConfirmedBooking | null;
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    typeof candidate.confirmation === 'object' &&
    typeof candidate.confirmation.uid === 'string' &&
    typeof candidate.confirmation.startUtc === 'string' &&
    typeof candidate.hostName === 'string'
  );
};

export function loadConfirmation(uid: string, routerState: unknown): ConfirmedBooking | undefined {
  if (isConfirmedBooking(routerState) && routerState.confirmation.uid === uid) return routerState;
  try {
    const raw = window.sessionStorage.getItem(keyOf(uid));
    const parsed: unknown = raw === null ? undefined : JSON.parse(raw);
    return isConfirmedBooking(parsed) && parsed.confirmation.uid === uid ? parsed : undefined;
  } catch {
    return undefined;
  }
}
