/** Per-owner availability version; missing means 0. */
export const availabilityVersionKey = (ownerId: string): string => `avail:ver:${ownerId}`;

export interface SlotsCacheKeyParts {
  ownerId: string;
  /** The owner's version; Phase 13 collective events: every host's, joined (`3.0.12`). */
  version: number | string;
  eventTypeId: string;
  duration: number;
  /** Canonical zone name, so one zone never makes two entries. */
  timeZone: string;
  /** Invitee-local dates, `YYYY-MM-DD`. */
  from: string;
  to: string;
  /**
   * Phase 11: a variant of the event's slots under its own key, e.g. `link:<id>` for a single-use
   * link (its date range and focus-block rule differ from the public page's). Omitted = public.
   */
  variant?: string | undefined;
}

/** One cached slots response. The version is part of the key, so a bump orphans every old entry. */
export const slotsCacheKey = (parts: SlotsCacheKeyParts): string =>
  [
    'slots',
    parts.ownerId,
    `v${String(parts.version)}`,
    parts.eventTypeId,
    String(parts.duration),
    parts.timeZone,
    parts.from,
    parts.to,
    ...(parts.variant === undefined ? [] : [parts.variant]),
  ].join(':');
