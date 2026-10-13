import { z } from 'zod';

/**
 * What a push is about. `test` is "Send test" from Settings (no booking); `alert` is a delivery
 * alert (Phase 10 M7) and carries its own text.
 */
export const PUSH_KINDS = ['created', 'rescheduled', 'cancelled', 'test', 'alert'] as const;
export type PushKind = (typeof PUSH_KINDS)[number];

/** The kinds about one booking (they name it). */
export const BOOKING_PUSH_KINDS = ['created', 'rescheduled', 'cancelled'] as const;
export type BookingPushKind = (typeof BOOKING_PUSH_KINDS)[number];

const isBookingKind = (kind: PushKind): kind is BookingPushKind =>
  (BOOKING_PUSH_KINDS as readonly string[]).includes(kind);

export const pushSendSchema = z
  .strictObject({
    userId: z.uuid(),
    kind: z.enum(PUSH_KINDS),
    bookingId: z.uuid().optional(),
    alert: z
      .strictObject({
        key: z.string().min(1).max(200),
        title: z.string().min(1).max(200),
        body: z.string().min(1).max(1000),
      })
      .optional(),
  })
  .refine((payload) => !isBookingKind(payload.kind) || payload.bookingId !== undefined, {
    message: 'A booking push names its booking',
    path: ['bookingId'],
  })
  .refine((payload) => payload.kind !== 'alert' || payload.alert !== undefined, {
    message: 'An alert push carries its text',
    path: ['alert'],
  });
export type PushSendPayload = z.infer<typeof pushSendSchema>;
