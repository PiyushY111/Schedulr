import { z } from 'zod';

import type { PublicBotCheck } from '../booking/bot-check';
import { locationSchema } from '../locations';
import type { Location } from '../locations';
import { ianaTimeZone } from '../schemas/common';

/**
 * Phase 11 M4 group-time polls: the owner offers 3–10 free times; anyone with the link votes
 * Yes / If needed / No and can change their answers later through a personal edit link.
 */
export const POLL_MIN_OPTIONS = 3;
export const POLL_MAX_OPTIONS = 10;
export const POLL_MAX_INVITEES = 50;
/** Options start at least this long after the deadline, so the owner can still finalize. */
export const POLL_DEADLINE_GAP_MIN = 60;

export const POLL_CHOICES = ['YES', 'IF_NEEDED', 'NO'] as const;
export type PollChoice = (typeof POLL_CHOICES)[number];

export const POLL_STATUSES = ['OPEN', 'CLOSED', 'FINALIZED', 'CANCELLED'] as const;
export type PollStatus = (typeof POLL_STATUSES)[number];

const RFC_3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const instant = z.string().regex(RFC_3339, 'Use an ISO instant, like 2026-10-20T10:00:00Z');

const personName = z.string().trim().min(1, 'Add a name').max(120, 'Use at most 120 characters');
const personEmail = z.email('Use a valid email address').max(254);

export const pollInviteeSchema = z.strictObject({ name: personName, email: personEmail });
export type PollInvitee = z.output<typeof pollInviteeSchema>;

/**
 * `POST /polls`. Cross-row rules (options free right now, after the deadline, not overlapping)
 * are the API's: it answers 400 / 409 naming the options.
 */
export const pollCreateSchema = z.strictObject({
  title: z.string().trim().min(1, 'Add a title').max(120, 'Use at most 120 characters'),
  description: z.string().trim().max(2000, 'Use at most 2000 characters').optional(),
  durationMin: z.int().min(5, 'At least 5 minutes').max(720, 'At most 12 hours'),
  /** Null: the host shares the details later. */
  location: locationSchema.nullable(),
  /** The zone the poll is shown in by default. */
  timeZone: ianaTimeZone,
  /** Voting closes here. */
  deadline: instant,
  /** Hold every option until the deadline (hidden from everyone else's booking pages). */
  holdSlots: z.boolean().default(false),
  /** Voters see each other's names next to the counts. */
  showVoterNames: z.boolean().default(true),
  options: z
    .array(z.strictObject({ startUtc: instant }))
    .min(POLL_MIN_OPTIONS, `Offer at least ${String(POLL_MIN_OPTIONS)} times`)
    .max(POLL_MAX_OPTIONS, `Offer at most ${String(POLL_MAX_OPTIONS)} times`),
  invitees: z
    .array(pollInviteeSchema)
    .max(POLL_MAX_INVITEES, `Invite at most ${String(POLL_MAX_INVITEES)} people`)
    .default([]),
});

export type PollCreate = z.output<typeof pollCreateSchema>;
export type PollCreateInput = z.input<typeof pollCreateSchema>;

/**
 * `PATCH /polls/:id` while the poll is open: wording, a later deadline, invitees in or out.
 * Options never change here (they are fixed once anyone has voted; M4 keeps them fixed always).
 */
export const pollUpdateSchema = z
  .strictObject({
    title: z.string().trim().min(1, 'Add a title').max(120).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    deadline: instant.optional(),
    addInvitees: z.array(pollInviteeSchema).max(POLL_MAX_INVITEES).optional(),
    removeVoterIds: z.array(z.uuid()).max(POLL_MAX_INVITEES).optional(),
  })
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), {
    message: 'Change at least one thing',
  });

export type PollUpdate = z.output<typeof pollUpdateSchema>;

export const pollsQuerySchema = z.strictObject({ status: z.enum(POLL_STATUSES).optional() });
export type PollsQuery = z.output<typeof pollsQuerySchema>;

const choicesSchema = z
  .array(z.strictObject({ optionId: z.uuid(), choice: z.enum(POLL_CHOICES) }))
  .min(1, 'Answer every time')
  .max(POLL_MAX_OPTIONS);

/** `POST /public/polls/:token/votes` (the `bot` fields travel beside it, as for bookings). */
export const voteCreateSchema = z.strictObject({
  name: personName,
  email: personEmail,
  choices: choicesSchema,
});
export type VoteCreate = z.output<typeof voteCreateSchema>;

/** `PUT /public/polls/:token/votes/:editToken`: every option, again. */
export const voteUpdateSchema = z.strictObject({ choices: choicesSchema });
export type VoteUpdate = z.output<typeof voteUpdateSchema>;

/**
 * `POST /polls/:id/finalize` (M5): the chosen option, and who attends. Without attendees the
 * API takes the voters who answered Yes or If needed for that option (D5).
 */
export const pollFinalizeSchema = z.strictObject({
  optionId: z.uuid('Choose a time'),
  attendeeVoterIds: z.array(z.uuid()).min(1, 'Choose at least one attendee').max(200).optional(),
});
export type PollFinalize = z.output<typeof pollFinalizeSchema>;

export interface PollChoiceCounts {
  yes: number;
  ifNeeded: number;
  no: number;
}

/** M5 results: Yes counts twice, If needed once. */
export const pollScoreOf = (counts: PollChoiceCounts): number => counts.yes * 2 + counts.ifNeeded;

/** The option with the best score; ties go to the earliest (null when there are none). */
export function bestOptionIdOf(
  options: readonly { id: string; startUtc: string; counts: PollChoiceCounts }[],
): string | null {
  let best: (typeof options)[number] | undefined;
  for (const option of options) {
    if (best === undefined) {
      best = option;
      continue;
    }
    const [score, bestScore] = [pollScoreOf(option.counts), pollScoreOf(best.counts)];
    // ISO instants in UTC sort as text.
    if (score > bestScore || (score === bestScore && option.startUtc < best.startUtc))
      best = option;
  }
  return best?.id ?? null;
}

export interface PollOptionView {
  id: string;
  startUtc: string;
  endUtc: string;
  position: number;
  counts: PollChoiceCounts;
}

export interface PollVoterView {
  id: string;
  name: string;
  email: string;
  invited: boolean;
  votedAt: string | null;
  /** optionId → choice (missing: not answered yet). */
  choices: Record<string, PollChoice>;
}

/** One row of the owner's poll list. */
export interface PollSummary {
  id: string;
  title: string;
  status: PollStatus;
  deadline: string;
  durationMin: number;
  holdSlots: boolean;
  optionCount: number;
  voterCount: number;
  votedCount: number;
  createdAt: string;
}

/** `GET /polls/:id`: everything the results grid needs. */
export interface PollDetail extends PollSummary {
  /** M5: the chosen option and its booking, once finalized. */
  finalizedOptionId: string | null;
  bookingUid: string | null;
  description: string | null;
  timeZone: string;
  location: Location | null;
  showVoterNames: boolean;
  options: PollOptionView[];
  voters: PollVoterView[];
}

/** `GET /polls/:id/availability` (M5): each option checked again right now (this poll's holds aside). */
export interface PollOptionAvailability {
  optionId: string;
  free: boolean;
  /** Why not: 'taken' (busy or booked), 'held', 'limit', 'unavailable', 'rule', 'past'. */
  reason: string | null;
}

/** `POST /polls/:id/finalize`: the finalized poll and the booking it became. */
export interface FinalizedPoll {
  poll: PollDetail;
  booking: { uid: string };
}

/** `POST /polls`: the poll and its public link (copyable again later, D2). */
export interface CreatedPoll extends PollDetail {
  url: string;
}

/** A public option: counts, and who answered what when the owner shows names. */
export interface PublicPollOption extends PollOptionView {
  voters: { name: string; choice: PollChoice }[];
}

/** `GET /public/polls/:token`. */
export interface PublicPollView {
  title: string;
  description: string | null;
  hostName: string;
  durationMin: number;
  /** Kind only: addresses are shared once a time is chosen. */
  locationKind: string | null;
  timeZone: string;
  deadline: string;
  status: PollStatus;
  /** False once the deadline passed or the poll stopped being open. */
  votingOpen: boolean;
  showVoterNames: boolean;
  options: PublicPollOption[];
  /** Phase 8 M2: present when the API wants the vote form's bot checks. */
  botCheck?: PublicBotCheck | null;
}

/** A voter's own answers (after voting, and through the edit link). */
export interface VoteView {
  voterId: string;
  name: string;
  email: string;
  choices: { optionId: string; choice: PollChoice }[];
  /** The personal edit link (also emailed). */
  editUrl: string;
}
