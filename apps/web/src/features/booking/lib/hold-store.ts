import type { HoldView } from '@scheduler/shared';

export interface StoredHold extends HoldView {
  startUtc: string;
}

const keyOf = (username: string, slug: string) => `booking-hold:${username}/${slug}`;

/**
 * The hold taken on the event page, kept for the form step in sessionStorage (it survives a
 * reload of the form, not the tab). Storage failures only lose the countdown.
 */
export function rememberHold(username: string, slug: string, hold: StoredHold): void {
  try {
    window.sessionStorage.setItem(keyOf(username, slug), JSON.stringify(hold));
  } catch {
    // No storage: the form works without the hold id (the database decides).
  }
}

const isStoredHold = (value: unknown): value is StoredHold =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as StoredHold).holdId === 'string' &&
  typeof (value as StoredHold).expiresAt === 'string' &&
  typeof (value as StoredHold).startUtc === 'string';

/** The hold for this slot, if this tab took one. */
export function recallHold(
  username: string,
  slug: string,
  startUtc: string,
): StoredHold | undefined {
  try {
    const raw = window.sessionStorage.getItem(keyOf(username, slug));
    const parsed: unknown = raw === null ? undefined : JSON.parse(raw);
    return isStoredHold(parsed) && parsed.startUtc === startUtc ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function forgetHold(username: string, slug: string): void {
  try {
    window.sessionStorage.removeItem(keyOf(username, slug));
  } catch {
    // Nothing stored.
  }
}
