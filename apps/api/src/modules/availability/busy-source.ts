import type { Interval } from '@scheduler/scheduling';

/** Where busy time comes from: Google busy blocks (Phase 5) and bookings (Phase 6). */
export interface BusySource {
  listBusy(ownerId: string, range: Interval): Promise<Interval[]>;
}

/** Phase 4 (decision D6): nothing is busy yet. */
export const emptyBusySource: BusySource = { listBusy: () => Promise.resolve([]) };
