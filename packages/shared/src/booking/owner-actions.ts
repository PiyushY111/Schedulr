import { z } from 'zod';

import { locationSchema } from '../locations/schema';

/** Phase 10 M3 `POST /bookings/:uid/request-reschedule`. */
export const requestRescheduleSchema = z.strictObject({
  message: z.string().trim().max(1000, 'Use at most 1000 characters').optional(),
});
export type RequestReschedule = z.infer<typeof requestRescheduleSchema>;

/** `POST /bookings/:uid/attendees/:attendeeId/no-show` (only after the start). */
export const noShowSchema = z.strictObject({ noShow: z.boolean() });

/** `PATCH /bookings/:uid/location`; `notify: false` updates the calendar without emailing. */
export const editLocationSchema = z.strictObject({
  location: locationSchema,
  notify: z.boolean().default(true),
});
export type EditLocation = z.output<typeof editLocationSchema>;

/** `POST /bookings/:uid/resend-confirmation` (3 per booking per hour). */
export const resendConfirmationSchema = z.strictObject({ audience: z.enum(['invitee', 'owner']) });
export type ResendConfirmation = z.infer<typeof resendConfirmationSchema>;

export const FEEDBACK_COMMENT_MAX = 2000;

/** `POST /public/feedback/:token` (Phase 10 D3): one submission per booking. */
export const feedbackSubmitSchema = z.strictObject({
  rating: z
    .int('Choose a rating from 1 to 5')
    .min(1, 'Choose a rating from 1 to 5')
    .max(5, 'Choose a rating from 1 to 5'),
  comment: z
    .string()
    .trim()
    .max(FEEDBACK_COMMENT_MAX, `Use at most ${String(FEEDBACK_COMMENT_MAX)} characters`)
    .optional()
    .transform((value) => (value === '' ? undefined : value)),
  /** Phase 8 bot check fields, when the page sends them. */
  bot: z.unknown().optional(),
});
export type FeedbackSubmit = z.output<typeof feedbackSubmitSchema>;

/** `GET /public/feedback/:token`: what the page shows. */
export interface FeedbackPageView {
  status: 'open' | 'submitted';
  title: string;
  hostName: string;
  startUtc: string;
  endUtc: string;
  timeZone: string;
}

/** `GET /public/reschedule-requests/:token`: who to prefill the booking page with. */
export interface RescheduleRequestView {
  username: string;
  eventSlug: string;
  name: string;
  email: string;
  /** By question id, as the booking form takes them. */
  answers: Record<string, unknown>;
  message: string | null;
}
