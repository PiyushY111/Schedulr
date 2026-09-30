import { useMutation } from '@tanstack/react-query';

import { HOLD_SESSION_HEADER, IDEMPOTENCY_KEY_HEADER } from '@scheduler/shared';
import type { BookingConfirmation, BookingRequest } from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';
import { useHoldSession } from '../hooks/use-hold-session.ts';

export interface CreateBookingInput {
  username: string;
  slug: string;
  body: BookingRequest;
  idempotencyKey: string;
}

export function useCreateBooking() {
  const session = useHoldSession();
  return useMutation({
    mutationFn: ({ username, slug, body, idempotencyKey }: CreateBookingInput) =>
      apiClient.post<BookingConfirmation>(
        `/public/bookings/${encodeURIComponent(username)}/${encodeURIComponent(slug)}`,
        body,
        { headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey, [HOLD_SESSION_HEADER]: session } },
      ),
  });
}

/** `details.nextSlots` of a 409 SLOT_TAKEN: the next free times to offer instead. */
export interface NextSlot {
  startUtc: string;
  endUtc: string;
}

export function nextSlotsOf(details: unknown): NextSlot[] {
  const slots = (details as { nextSlots?: unknown } | undefined)?.nextSlots;
  if (!Array.isArray(slots)) return [];
  return slots.filter(
    (slot): slot is NextSlot =>
      typeof (slot as NextSlot).startUtc === 'string' &&
      typeof (slot as NextSlot).endUtc === 'string',
  );
}
