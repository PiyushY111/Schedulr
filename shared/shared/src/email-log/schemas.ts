import { z } from 'zod';

/** Same values as the Prisma enums (the web app does not depend on the database). */
export const EMAIL_STATUS_VALUES = [
  'QUEUED',
  'SENDING',
  'DEFERRED',
  'SENT',
  'BOUNCED',
  'COMPLAINED',
  'FAILED',
  'SUPPRESSED',
  'CANCELLED',
] as const;
export type EmailStatusValue = (typeof EMAIL_STATUS_VALUES)[number];

export const EMAIL_CATEGORY_VALUES = [
  'ACCOUNT',
  'TRANSACTIONAL',
  'REMINDER',
  'DIGEST',
  'TEST',
  'ALERT',
] as const;
export type EmailCategoryValue = (typeof EMAIL_CATEGORY_VALUES)[number];

export const SUPPRESSION_REASONS = ['HARD_BOUNCE', 'COMPLAINT', 'UNSUBSCRIBE', 'MANUAL'] as const;
export type SuppressionReasonValue = (typeof SUPPRESSION_REASONS)[number];

export const MESSAGE_LOG_PAGE = 50;
const MAX_PAGE = 100;

/** `a,b,c` (one query parameter, shareable in a URL) → a non-empty list of `values`. */
const csvOf = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .max(500)
    .transform((raw) => raw.split(',').filter((part) => part !== ''))
    .pipe(z.array(z.enum(values)).min(1));

const cursor = z.string().max(500).optional();
const limit = z.coerce.number().int().min(1).max(MAX_PAGE).default(MESSAGE_LOG_PAGE);

/** `GET /email/messages` (Phase 10 M6). `from`/`to` are instants (the client resolves dates). */
export const emailMessagesQuerySchema = z
  .strictObject({
    status: csvOf(EMAIL_STATUS_VALUES).optional(),
    category: csvOf(EMAIL_CATEGORY_VALUES).optional(),
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    bookingId: z.uuid().optional(),
    /** The recipient's domain, e.g. `gmail.com`. */
    domain: z.string().trim().toLowerCase().min(1).max(253).optional(),
    /** Recipient or subject contains (trigram index). */
    q: z.string().trim().min(3, 'Type at least 3 characters').max(100).optional(),
    cursor,
    limit,
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: 'The end must not be before the start',
    path: ['to'],
  });
export type EmailMessagesQuery = z.output<typeof emailMessagesQuerySchema>;

/** `POST /email/test-send`: another address than the owner's needs a recent sign-in. */
export const testSendRequestSchema = z.strictObject({
  template: z.string().min(1).max(100),
  to: z.email().optional(),
});
export type TestSendRequest = z.infer<typeof testSendRequestSchema>;

export const suppressionsQuerySchema = z.strictObject({
  q: z.string().trim().min(1).max(254).optional(),
  reason: z.enum(SUPPRESSION_REASONS).optional(),
  cursor,
  limit,
});
export type SuppressionsQuery = z.output<typeof suppressionsQuerySchema>;

/** A manual suppression always stops all mail to the address. */
export const suppressionCreateSchema = z.strictObject({
  email: z.email().transform((email) => email.toLowerCase()),
});
export type SuppressionCreate = z.output<typeof suppressionCreateSchema>;

/** `DELETE /email/suppressions/:id?confirmComplaint=true`: complaints need the extra yes. */
export const suppressionDeleteQuerySchema = z.strictObject({
  confirmComplaint: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});
