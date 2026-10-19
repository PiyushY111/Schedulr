import type { SlotEventType } from '../../availability/repository';

/** Phase 13 M2: who a new booking of an event belongs to, and which host locks it takes. */
export interface HostPlan {
  /**
   * `bookings.host_id`: emails, .ics ORGANIZER, the Google event's calendar. Round robin: a
   * placeholder; the transaction assigns the real host (M3).
   */
  organizerId: string;
  /** Collective events: every other active host (a HOST row each, in the same transaction). */
  coHostIds: string[];
  /**
   * Advisory locks to hold (`withHostLock` sorts them): the owner (their durable holds and
   * rules) and every host, so two bookings touching any shared host serialise.
   */
  lockIds: string[];
}

/**
 * The organizer is the event's first host (the owner when they host, see SlotEventType.hosts);
 * a reschedule keeps the booking's own organizer, so its Google event stays on one calendar.
 */
export function hostPlanOf(
  eventType: Pick<SlotEventType, 'ownerId' | 'kind' | 'hosts'>,
  organizerId: string = eventType.hosts[0] ?? eventType.ownerId,
): HostPlan {
  const coHostIds =
    eventType.kind === 'COLLECTIVE' ? eventType.hosts.filter((id) => id !== organizerId) : [];
  // Round robin: any host may be assigned inside the transaction, so every host is locked.
  const others = eventType.kind === 'ROUND_ROBIN' ? eventType.hosts : coHostIds;
  return {
    organizerId,
    coHostIds,
    lockIds: [...new Set([eventType.ownerId, organizerId, ...others])],
  };
}
