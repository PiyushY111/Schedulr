import { z } from 'zod';

/** Phase 11 M4/M5 poll emails (worker renders them; category TRANSACTIONAL). */
export const POLL_EMAIL_KINDS = [
  'invite',
  'vote-receipt',
  'cancelled',
  /** M5: a voter who is not an attendee hears which time was chosen. */
  'finalized',
  /** M5: an invitee who has not voted yet, a day before voting closes. */
  'reminder',
  /** M5, to the owner: voting closes tomorrow (with the current leader). */
  'owner-closing',
  /** M5, to the owner: voting closed; results and "Finalize". */
  'owner-closed',
] as const;
export type PollEmailKind = (typeof POLL_EMAIL_KINDS)[number];

/** Kinds whose `data.link` is required (a voter's edit link, or the owner's poll page). */
const LINKED: ReadonlySet<PollEmailKind> = new Set([
  'invite',
  'vote-receipt',
  'reminder',
  'owner-closing',
  'owner-closed',
]);

/**
 * `poll-email`. `data.link` may be a voter's personal edit link (a secret): the job is removed on
 * completion and the dead-letter copy redacts `data.link`, as for `send-auth`.
 */
export const pollEmailSchema = z
  .strictObject({
    kind: z.enum(POLL_EMAIL_KINDS),
    to: z.email(),
    data: z.strictObject({
      name: z.string().min(1).max(120),
      pollTitle: z.string().min(1).max(120),
      hostName: z.string().min(1).max(120),
      deadline: z.iso.datetime({ offset: true }),
      timeZone: z.string().min(1).max(64),
      link: z.url({ protocol: /^https?$/ }).optional(),
      /** `finalized`: the chosen time. */
      startUtc: z.iso.datetime({ offset: true }).optional(),
      endUtc: z.iso.datetime({ offset: true }).optional(),
      /** Owner mail: the leading option and its counts, as one line. */
      summary: z.string().min(1).max(500).optional(),
    }),
  })
  .refine((payload) => !LINKED.has(payload.kind) || payload.data.link !== undefined, {
    message: 'This email carries a link',
    path: ['data', 'link'],
  })
  .refine(
    (payload) =>
      payload.kind !== 'finalized' ||
      (payload.data.startUtc !== undefined && payload.data.endUtc !== undefined),
    { message: 'The chosen time is part of this email', path: ['data', 'startUtc'] },
  );

export type PollEmailPayload = z.infer<typeof pollEmailSchema>;
