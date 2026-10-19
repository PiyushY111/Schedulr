import { useMutation } from '@tanstack/react-query';

import {
  HOLD_SESSION_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  SHARE_SNIPPET_TOKEN_FIELD,
  SINGLE_USE_TOKEN_FIELD,
  WAITLIST_TOKEN_FIELD,
} from '@scheduler/shared';
import type { BookingConfirmation, BookingRequest, BotCheck } from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';
import { useHoldSession } from '../hooks/use-hold-session.ts';

export interface CreateBookingInput {
  username: string;
  slug: string;
  body: BookingRequest;
  /** Phase 8 M2: sent beside the booking, outside the Idempotency-Key's request hash. */
  bot?: BotCheck | undefined;
  idempotencyKey: string;
  /** Phase 11 M2: book through a single-use link (sent in the body, never in the URL). */
  singleUseToken?: string | undefined;
  /** Phase 11 M6: book the signed time of a shared-availability snippet link (in the body). */
  shareSnippetToken?: string | undefined;
  /** Phase 13 M6: claim a waitlist offer (the claim token, in the body). */
  waitlistToken?: string | undefined;
}

export function useCreateBooking() {
  const session = useHoldSession();
  return useMutation({
    // The form shows its own Retry-After countdown: no global toast.
    meta: { handlesRateLimit: true },
    mutationFn: ({
      username,
      slug,
      body,
      bot,
      idempotencyKey,
      singleUseToken,
      shareSnippetToken,
      waitlistToken,
    }: CreateBookingInput) => {
      const payload = bot === undefined ? body : { ...body, bot };
      if (waitlistToken !== undefined) {
        return apiClient.post<BookingConfirmation>(
          '/public/bookings',
          { ...payload, [WAITLIST_TOKEN_FIELD]: waitlistToken },
          { headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey } },
        );
      }
      if (shareSnippetToken !== undefined) {
        return apiClient.post<BookingConfirmation>(
          '/public/bookings',
          { ...payload, [SHARE_SNIPPET_TOKEN_FIELD]: shareSnippetToken },
          { headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey } },
        );
      }
      if (singleUseToken !== undefined) {
        return apiClient.post<BookingConfirmation>(
          '/public/bookings',
          { ...payload, [SINGLE_USE_TOKEN_FIELD]: singleUseToken },
          { headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey } },
        );
      }
      return apiClient.post<BookingConfirmation>(
        `/public/bookings/${encodeURIComponent(username)}/${encodeURIComponent(slug)}`,
        payload,
        { headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey, [HOLD_SESSION_HEADER]: session } },
      );
    },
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
