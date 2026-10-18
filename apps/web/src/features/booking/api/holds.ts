import { useMutation } from '@tanstack/react-query';

import { HOLD_SESSION_HEADER } from '@scheduler/shared';
import type { HoldCreate, HoldView } from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';
import { useHoldSession } from '../hooks/use-hold-session.ts';

/** Soft-hold a slot for this tab while the invitee fills in the form. */
export function useCreateHold() {
  const session = useHoldSession();
  return useMutation({
    mutationFn: (body: HoldCreate) =>
      apiClient.post<HoldView>('/public/holds', body, {
        headers: { [HOLD_SESSION_HEADER]: session },
      }),
  });
}

/** Give a held slot back (the invitee went back to pick another time). */
export function useReleaseHold() {
  const session = useHoldSession();
  return useMutation({
    mutationFn: (holdId: string) =>
      apiClient.delete<undefined>(`/public/holds/${encodeURIComponent(holdId)}`, {
        headers: { [HOLD_SESSION_HEADER]: session },
      }),
  });
}

/** Errors meaning "someone else got there first": pick another time. */
export const SLOT_GONE_CODES: ReadonlySet<string> = new Set([
  'SLOT_HELD',
  'SLOT_TAKEN',
  /** Phase 12: the group session filled up. */
  'SEATS_FULL',
  'SLOT_UNAVAILABLE',
]);
