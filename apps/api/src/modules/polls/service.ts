import { randomUUID } from 'node:crypto';

import type { PollEmailKind } from '@scheduler/jobs';
import { DAY_MS, fromIsoUtc, MINUTE_MS, toIsoUtc } from '@scheduler/scheduling';
import type { EpochMs, Interval } from '@scheduler/scheduling';
import { ErrorCode, eventLocationsSchema, POLL_DEADLINE_GAP_MIN } from '@scheduler/shared';
import type {
  CreatedPoll,
  FinalizedPoll,
  PollCreate,
  PollDetail,
  PollFinalize,
  PollOptionAvailability,
  PollInvitee,
  PollOptionView,
  PollSummary,
  PollUpdate,
  PollVoterView,
  PublicPollView,
  VoteCreate,
  VoteUpdate,
  VoteView,
} from '@scheduler/shared';
import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../../lib/clock';
import { AppError, fieldError, GoneError, NotFoundError } from '../../lib/errors';
import { decryptToken, encryptToken, generateToken, hashToken } from '../../lib/tokens';
import type { SlotEventType } from '../availability/repository';
import type { SlotsQuery } from '../availability/schemas';
import type { AvailabilityService, SlotCheck } from '../availability/service';
import type { BookingService } from '../bookings/booking.service';
import type { BotGuard } from '../bookings/bot-guard';
import { disabledBotGuard } from '../bookings/bot-guard';
import type { DurableHoldService } from '../holds/durable.service';

import { VoterExistsError } from './repository';
import type {
  NewVoter,
  PollRecord,
  PollRepository,
  PollVoteRecord,
  PollVoterRecord,
} from './repository';

/** A poll may run (and its options reach) at most a year ahead. */
const MAX_AHEAD_MS = 365 * DAY_MS;
/** The free-slot picker offers a start every this many minutes. */
const PICKER_STEP_MIN = 30;
/** Options are 5-minute marks (the free-slot calendar's grid; the hidden event's step). */
const OPTION_GRID_MS = 5 * MINUTE_MS;

export interface PollEmail {
  kind: PollEmailKind;
  to: string;
  name: string;
  poll: PollRecord;
  /** Invites and receipts: the voter's personal edit link. */
  link?: string;
  /** `finalized`: the chosen time. */
  startUtc?: EpochMs;
  endUtc?: EpochMs;
}

export interface PollServiceDeps {
  polls: PollRepository;
  availability: Pick<AvailabilityService, 'eventTypeFor' | 'check' | 'freeSlotsFor'>;
  holds: Pick<DurableHoldService, 'create' | 'releaseBySource' | 'extendBySource' | 'activeFor'>;
  /** M5: the one booking service (finalize books through it). */
  bookings: Pick<BookingService, 'createInternal'>;
  /** M5: the reminder and close jobs (failures are logged by the caller; reconcile repairs). */
  jobs?: {
    schedule: (pollId: string, deadline: EpochMs) => Promise<unknown>;
    cancel: (pollId: string) => Promise<unknown>;
  };
  cipher: Pick<TokenCipher, 'encrypt' | 'decrypt'>;
  clock: Clock;
  webUrl: string;
  /** Queues one poll email (invite, receipt, cancelled). */
  sendEmail: (email: PollEmail) => Promise<unknown>;
  /** Tells the owner about a new vote (batched by the caller: one push per poll per 10 min). */
  notifyVote?: (poll: PollRecord, voterName: string) => Promise<void>;
  /** Phase 8 M2: honeypot + signed timing + Turnstile on the vote form. Defaults to off. */
  botGuard?: BotGuard;
}

const notFound = () => new NotFoundError('This poll does not exist');
const pollGone = (poll: PollRecord) =>
  poll.status === 'FINALIZED'
    ? new GoneError(ErrorCode.POLL_FINALIZED, 'A time was already chosen for this poll')
    : new GoneError(ErrorCode.POLL_CLOSED, 'Voting on this poll has closed');

const tokenPlace = (id: string) => ({ kind: 'poll', id }) as const;
/** The bot guard signs per "event": a poll is its own one. */
const botSlugOf = (pollId: string) => `poll-${pollId}`;

const toVoteRecords = (choices: VoteCreate['choices']): PollVoteRecord[] =>
  choices.map(({ optionId, choice }) => ({ optionId, choice }));

function countsOf(poll: PollRecord, optionId: string) {
  const counts = { yes: 0, ifNeeded: 0, no: 0 };
  for (const voter of poll.voters) {
    const vote = voter.votes.find((item) => item.optionId === optionId);
    if (vote?.choice === 'YES') counts.yes += 1;
    else if (vote?.choice === 'IF_NEEDED') counts.ifNeeded += 1;
    else if (vote?.choice === 'NO') counts.no += 1;
  }
  return counts;
}

const optionViewOf = (poll: PollRecord) =>
  poll.options.map((option): PollOptionView => ({
    id: option.id,
    startUtc: toIsoUtc(option.start),
    endUtc: toIsoUtc(option.end),
    position: option.position,
    counts: countsOf(poll, option.id),
  }));

const voterViewOf = (voter: PollVoterRecord): PollVoterView => ({
  id: voter.id,
  name: voter.name,
  email: voter.email,
  invited: voter.invited,
  votedAt: voter.votedAt === null ? null : toIsoUtc(voter.votedAt),
  choices: Object.fromEntries(voter.votes.map((vote) => [vote.optionId, vote.choice])),
});

const locationOf = (poll: PollRecord) =>
  (eventLocationsSchema.safeParse(poll.locations).data ?? [])[0] ?? null;

const isVotingOpen = (poll: PollRecord, now: EpochMs) =>
  poll.status === 'OPEN' && poll.deadline > now;

/**
 * Option starts: 5-minute marks, unique, not overlapping (for the poll's duration), each at least
 * an hour after the deadline and within a year. Sorted; 400 on the first problem.
 */
function optionRanges(input: PollCreate, deadline: EpochMs, now: EpochMs): Interval[] {
  const durationMs = input.durationMin * MINUTE_MS;
  const starts = input.options.map((option) => fromIsoUtc(option.startUtc)).sort((a, b) => a - b);
  const earliest = deadline + POLL_DEADLINE_GAP_MIN * MINUTE_MS;
  for (const [index, start] of starts.entries()) {
    if (start % OPTION_GRID_MS !== 0)
      throw fieldError(['options'], 'Pick times on a 5-minute mark');
    if (start < earliest)
      throw fieldError(['options'], 'Each time must start at least an hour after voting closes');
    if (start + durationMs > now + MAX_AHEAD_MS)
      throw fieldError(['options'], 'Pick times within a year');
    const previous = starts[index - 1];
    if (previous !== undefined && start < previous + durationMs)
      throw fieldError(['options'], 'Times must not overlap');
  }
  return starts.map((start) => ({ start, end: start + durationMs }));
}

/**
 * The event a poll will get (repository `create`), before it exists: the owner's default schedule,
 * no buffers, notice or window; starts every 30 minutes (15 for short meetings) for the picker.
 */
export function draftEventType(ownerId: string, durationMin: number): SlotEventType {
  return {
    id: 'poll-draft',
    ownerId,
    durations: [durationMin],
    defaultDuration: durationMin,
    weekStart: 'MONDAY',
    secret: false,
    kind: 'ONE_OFF',
    hosts: [ownerId],
    settings: {
      bufferBeforeMin: 0,
      bufferAfterMin: 0,
      minNoticeMin: 0,
      windowType: 'INDEFINITE',
      windowRollingDays: null,
      windowBusinessDays: false,
      windowStartDate: null,
      windowEndDate: null,
      slotStepMin: durationMin >= PICKER_STEP_MIN ? PICKER_STEP_MIN : 15,
      dailyLimit: null,
      weeklyLimit: null,
      scheduleId: null,
      allowGuests: false,
      maxGuests: 0,
      redirectUrl: null,
      timeZoneMode: 'INVITEE',
      fixedTimeZone: null,
      rescheduleMinNoticeMin: null,
      cancelMinNoticeMin: null,
      maxReschedules: null,
      reminderOffsetsMin: [1440, 60],
      remindInvitee: true,
      remindOwner: true,
      followUpEnabled: false,
      followUpOffsetMin: 60,
      feedbackMode: 'BUILTIN',
      feedbackUrl: null,
      seatLimit: null,
      showAttendees: false,
      requiresApproval: false,
      approvalExpiryHours: 24,
      recurringEnabled: false,
      recurringFreqs: ['WEEKLY'],
      recurringMaxCount: 6,
      waitlistEnabled: false,
      waitlistMaxEntries: 20,
    },
  };
}

const unavailableReason = (outcome: Exclude<SlotCheck, 'ok'>): string =>
  typeof outcome === 'object' ? 'rule' : outcome;

/**
 * Phase 11 M4 polls: the owner offers free times (optionally held until the deadline); people vote
 * through the public link, each with a personal edit link. Finalizing (M5) books one option.
 */
export function createPollService(deps: PollServiceDeps) {
  const { polls, clock } = deps;
  const base = deps.webUrl.replace(/\/$/, '');
  const publicUrl = (token: string) => `${base}/p/${token}`;
  const editUrl = (pollToken: string, editToken: string) =>
    `${publicUrl(pollToken)}/v/${editToken}`;
  const botGuard = deps.botGuard ?? disabledBotGuard;

  const summaryOf = (poll: PollRecord): PollSummary => ({
    id: poll.id,
    title: poll.title,
    status: poll.status,
    deadline: toIsoUtc(poll.deadline),
    durationMin: poll.durationMin,
    holdSlots: poll.holdSlots,
    optionCount: poll.options.length,
    voterCount: poll.voters.length,
    votedCount: poll.voters.filter((voter) => voter.votedAt !== null).length,
    createdAt: toIsoUtc(poll.createdAt),
  });

  const detailOf = (poll: PollRecord): PollDetail => ({
    ...summaryOf(poll),
    finalizedOptionId: poll.finalizedOptionId,
    bookingUid: poll.bookingUid,
    description: poll.description,
    timeZone: poll.timeZone,
    location: locationOf(poll),
    showVoterNames: poll.showVoterNames,
    options: optionViewOf(poll),
    voters: poll.voters.map(voterViewOf),
  });

  const pollTokenOf = (poll: PollRecord) =>
    decryptToken(deps.cipher, poll.encryptedToken, tokenPlace(poll.id));

  async function owned(ownerId: string, id: string): Promise<PollRecord> {
    const poll = await polls.findOwned(ownerId, id);
    if (poll === null) throw new NotFoundError('Poll not found');
    return poll;
  }

  /** Emails are side effects: one that cannot be queued never fails the request. */
  async function email(message: PollEmail) {
    try {
      await deps.sendEmail(message);
    } catch {
      // Logged by the queue adapter; the voter still has the link on screen (or can ask again).
    }
  }

  /** New invitees: their rows (with edit-token hashes) and the raw links to email. */
  function inviteesOf(invitees: readonly PollInvitee[]) {
    const unique = [
      ...new Map(invitees.map((person) => [person.email.toLowerCase(), person])).values(),
    ];
    return unique.map((person) => {
      const token = generateToken();
      return { row: { ...person, editTokenHash: hashToken(token) }, token };
    });
  }

  async function sendInvites(
    poll: PollRecord,
    invited: readonly { row: NewVoter; token: string }[],
  ) {
    const pollToken = pollTokenOf(poll);
    await Promise.all(
      invited.map(({ row, token }) =>
        email({
          kind: 'invite',
          to: row.email,
          name: row.name,
          poll,
          link: editUrl(pollToken, token),
        }),
      ),
    );
  }

  /** Every option of the poll exactly once, nothing else. */
  function checkChoices(poll: PollRecord, choices: VoteCreate['choices']) {
    const ids = new Set(poll.options.map((option) => option.id));
    const answered = new Set(choices.map((choice) => choice.optionId));
    if (
      answered.size !== choices.length ||
      answered.size !== ids.size ||
      ![...answered].every((id) => ids.has(id))
    )
      throw fieldError(['choices'], 'Answer every time once');
  }

  async function byToken(token: string): Promise<PollRecord> {
    const poll = await polls.findByTokenHash(hashToken(token));
    if (poll === null) throw notFound();
    return poll;
  }

  async function voterOf(poll: PollRecord, editToken: string) {
    const voter = await polls.findVoterByEditTokenHash(hashToken(editToken));
    if (voter?.pollId !== poll.id) throw new NotFoundError('This edit link does not exist');
    return voter;
  }

  const voteViewOf = (voter: PollVoterRecord, pollToken: string, editToken: string): VoteView => ({
    voterId: voter.id,
    name: voter.name,
    email: voter.email,
    choices: voter.votes.map(({ optionId, choice }) => ({ optionId, choice })),
    editUrl: editUrl(pollToken, editToken),
  });

  /** Lifecycle jobs are side effects too: the reconcile job puts lost ones back. */
  async function scheduleJobs(poll: { id: string; deadline: EpochMs }) {
    try {
      await deps.jobs?.schedule(poll.id, poll.deadline);
    } catch {
      // Reconcile (every 15 min) restores them.
    }
  }

  async function cancelJobs(pollId: string) {
    try {
      await deps.jobs?.cancel(pollId);
    } catch {
      // A stale job finds the poll no longer open and does nothing.
    }
  }

  /** D5 by default: the voters who answered Yes or If needed; or the owner's own choice. */
  function attendeesOf(poll: PollRecord, optionId: string, chosen: readonly string[] | undefined) {
    if (chosen !== undefined) {
      const byId = new Map(poll.voters.map((voter) => [voter.id, voter]));
      if (!chosen.every((id) => byId.has(id)))
        throw fieldError(['attendeeVoterIds'], 'Choose people who are on this poll');
      return poll.voters.filter((voter) => chosen.includes(voter.id));
    }
    return poll.voters.filter((voter) =>
      voter.votes.some(
        (vote) =>
          vote.optionId === optionId && (vote.choice === 'YES' || vote.choice === 'IF_NEEDED'),
      ),
    );
  }

  async function notify(poll: PollRecord, voterName: string) {
    try {
      await deps.notifyVote?.(poll, voterName);
    } catch {
      // A missed push never fails a vote.
    }
  }

  return {
    // --- owner -----------------------------------------------------------------------------

    /**
     * `POST /polls`. The hidden event, the poll and its invitees are one transaction; then every
     * option must be free right now (Google busy, bookings, holds, owner rules) and, with
     * `holdSlots`, is held until the deadline. A refusal undoes the create (409 with the
     * options); invites go out last.
     */
    async create(ownerId: string, input: PollCreate): Promise<CreatedPoll> {
      const now = clock.now();
      const deadline = fromIsoUtc(input.deadline);
      if (deadline <= now) throw fieldError(['deadline'], 'Voting must close in the future');
      if (deadline > now + MAX_AHEAD_MS)
        throw fieldError(['deadline'], 'Voting must close within a year');
      const ranges = optionRanges(input, deadline, now);
      const id = randomUUID();
      const token = generateToken();
      const invited = inviteesOf(input.invitees);
      const poll = await polls.create({
        id,
        ownerId,
        title: input.title,
        description: input.description ?? null,
        durationMin: input.durationMin,
        timeZone: input.timeZone,
        deadline,
        holdSlots: input.holdSlots,
        showVoterNames: input.showVoterNames,
        publicTokenHash: hashToken(token),
        encryptedToken: encryptToken(deps.cipher, token, tokenPlace(id)),
        locations: input.location === null ? [] : [input.location],
        options: ranges,
        invitees: invited.map(({ row }) => row),
      });

      try {
        const eventType = await deps.availability.eventTypeFor(ownerId, poll.eventTypeId);
        if (eventType === null) throw new Error('A poll was created without its event type');
        const outcomes = await Promise.all(
          poll.options.map(async (option) => ({
            option,
            outcome: await deps.availability.check(eventType, option.start, poll.durationMin),
          })),
        );
        const unavailable = outcomes.filter(({ outcome }) => outcome !== 'ok');
        if (unavailable.length > 0) {
          throw new AppError(ErrorCode.SLOT_UNAVAILABLE, 409, 'Some of these times are not free', {
            details: {
              unavailable: unavailable.map(({ option, outcome }) => ({
                startUtc: toIsoUtc(option.start),
                reason: unavailableReason(outcome as Exclude<SlotCheck, 'ok'>),
              })),
            },
          });
        }
        if (poll.holdSlots) {
          await deps.holds.create(
            ownerId,
            poll.options.map((option) => ({
              source: 'POLL' as const,
              sourceId: poll.id,
              optionRef: option.id,
              range: { start: option.start, end: option.end },
              expiresAt: poll.deadline,
            })),
          );
        }
      } catch (error) {
        await polls.discard(ownerId, poll.id);
        throw error;
      }

      await sendInvites(poll, invited);
      await scheduleJobs(poll);
      return { ...detailOf(poll), url: publicUrl(token) };
    },

    /**
     * `GET /polls/slots`: the owner's free starts for a poll of `duration` (the builder's picker).
     * Busy time, bookings, holds and owner rules apply, as when the poll is created.
     */
    freeSlots: (ownerId: string, query: SlotsQuery & { duration: number }) =>
      deps.availability.freeSlotsFor(draftEventType(ownerId, query.duration), query),

    async list(ownerId: string, status?: PollDetail['status']): Promise<PollSummary[]> {
      const rows = await polls.list(ownerId, status);
      return rows.map((row) => ({
        ...row,
        deadline: toIsoUtc(row.deadline),
        createdAt: toIsoUtc(row.createdAt),
      }));
    },

    detail: async (ownerId: string, id: string): Promise<PollDetail> =>
      detailOf(await owned(ownerId, id)),

    /** D2: the public link again (any status; the page explains a closed poll). */
    async url(ownerId: string, id: string): Promise<{ url: string }> {
      return { url: publicUrl(pollTokenOf(await owned(ownerId, id))) };
    },

    /**
     * `PATCH /polls/:id` while OPEN: wording, a later deadline (still an hour before the first
     * option; holds follow), invitees in or out. Options never change here.
     */
    async update(ownerId: string, id: string, patch: PollUpdate): Promise<PollDetail> {
      const poll = await owned(ownerId, id);
      if (poll.status !== 'OPEN') throw pollGone(poll);
      let deadline: EpochMs | undefined;
      if (patch.deadline !== undefined) {
        deadline = fromIsoUtc(patch.deadline);
        if (deadline < poll.deadline)
          throw fieldError(['deadline'], 'The deadline can only move later');
        const first = Math.min(...poll.options.map((option) => option.start));
        if (deadline > first - POLL_DEADLINE_GAP_MIN * MINUTE_MS)
          throw fieldError(
            ['deadline'],
            'Voting must close at least an hour before the first time on offer',
          );
      }
      if (
        !(await polls.update(ownerId, id, {
          title: patch.title,
          description: patch.description,
          deadline,
        }))
      )
        throw pollGone(poll);
      if (deadline !== undefined && poll.holdSlots)
        await deps.holds.extendBySource(ownerId, 'POLL', poll.id, deadline);
      if (deadline !== undefined) await scheduleJobs({ id: poll.id, deadline });
      if (patch.removeVoterIds !== undefined && patch.removeVoterIds.length > 0)
        await polls.removeVoters(poll.id, patch.removeVoterIds);
      if (patch.addInvitees !== undefined && patch.addInvitees.length > 0) {
        const known = new Set(poll.voters.map((voter) => voter.email.toLowerCase()));
        const invited = inviteesOf(patch.addInvitees).filter(
          ({ row }) => !known.has(row.email.toLowerCase()),
        );
        if (invited.length > 0) {
          try {
            await polls.addInvitees(
              poll.id,
              invited.map(({ row }) => row),
            );
          } catch (error) {
            if (error instanceof VoterExistsError)
              throw fieldError(['addInvitees'], 'Someone with that email is already on the poll');
            throw error;
          }
          await sendInvites(await owned(ownerId, id), invited);
        }
      }
      return detailOf(await owned(ownerId, id));
    },

    /** `POST /polls/:id/cancel`: holds released, every voter told; idempotent once cancelled. */
    async cancel(ownerId: string, id: string): Promise<PollDetail> {
      const poll = await owned(ownerId, id);
      if (poll.status === 'CANCELLED') return detailOf(poll);
      if (!(await polls.cancel(ownerId, id, clock.now()))) throw pollGone(poll);
      await deps.holds.releaseBySource(ownerId, 'POLL', poll.id);
      await cancelJobs(poll.id);
      await Promise.all(
        poll.voters.map((voter) =>
          email({ kind: 'cancelled', to: voter.email, name: voter.name, poll }),
        ),
      );
      return detailOf(await owned(ownerId, id));
    },

    /**
     * `GET /polls/:id/availability` (M5): every option checked against the engine right now,
     * with this poll's own holds aside ("Still free" / "Now busy").
     */
    async availability(ownerId: string, id: string): Promise<PollOptionAvailability[]> {
      const poll = await owned(ownerId, id);
      const now = clock.now();
      const eventType = await deps.availability.eventTypeFor(ownerId, poll.eventTypeId);
      const first = Math.min(...poll.options.map((option) => option.start));
      const last = Math.max(...poll.options.map((option) => option.end));
      const own = (await deps.holds.activeFor(ownerId, { start: first, end: last }))
        .filter((hold) => hold.source === 'POLL' && hold.sourceId === poll.id)
        .map((hold) => hold.id);
      return Promise.all(
        poll.options.map(async (option): Promise<PollOptionAvailability> => {
          if (option.start <= now) return { optionId: option.id, free: false, reason: 'past' };
          if (eventType === null)
            return { optionId: option.id, free: false, reason: 'unavailable' };
          const outcome = await deps.availability.check(eventType, option.start, poll.durationMin, {
            excludeHoldIds: own,
          });
          return outcome === 'ok'
            ? { optionId: option.id, free: true, reason: null }
            : { optionId: option.id, free: false, reason: unavailableReason(outcome) };
        }),
      );
    },

    /**
     * `POST /polls/:id/finalize` (M5): the option becomes a booking through the booking service,
     * in one transaction with the poll's row lock, its option's hold consumed, its other holds
     * released and the poll FINALIZED. Every voter who does not attend is told the time; the
     * attendees get the normal booking confirmation. Allowed while OPEN or CLOSED.
     */
    async finalize(ownerId: string, id: string, input: PollFinalize): Promise<FinalizedPoll> {
      const poll = await owned(ownerId, id);
      const alreadyFinal = () =>
        new AppError(ErrorCode.POLL_FINALIZED, 409, 'A time was already chosen for this poll');
      if (poll.status === 'FINALIZED') throw alreadyFinal();
      if (poll.status === 'CANCELLED')
        throw new AppError(ErrorCode.CONFLICT, 409, 'This poll was cancelled');
      const option = poll.options.find((item) => item.id === input.optionId);
      if (option === undefined) throw fieldError(['optionId'], 'Choose one of the poll’s times');
      if (option.start <= clock.now())
        throw fieldError(['optionId'], 'This time has already started; choose a later one');
      const attendees = attendeesOf(poll, option.id, input.attendeeVoterIds);
      const [invitee, ...guests] = attendees;
      if (invitee === undefined)
        throw fieldError(['attendeeVoterIds'], 'Choose at least one person to invite');

      const confirmation = await deps.bookings.createInternal({
        ownerId,
        eventTypeId: poll.eventTypeId,
        startUtc: option.start,
        durationMin: poll.durationMin,
        timeZone: poll.timeZone,
        invitee: { name: invitee.name, email: invitee.email },
        guests: guests.map((guest) => ({ name: guest.name, email: guest.email })),
        idempotencyKey: `poll-finalize_${poll.id}`,
        ...(poll.holdSlots
          ? { consumeHold: { source: 'POLL' as const, sourceId: poll.id, optionRef: option.id } }
          : {}),
        pollId: poll.id,
        before: async (tx) => {
          // The row lock serialises finalizes of one poll (two tabs, a double click).
          const locked = await tx.lockPoll(poll.id);
          if (locked?.status === 'FINALIZED') throw alreadyFinal();
          if (locked === null || locked.status === 'CANCELLED')
            throw new AppError(ErrorCode.CONFLICT, 409, 'This poll was cancelled');
        },
        after: async (tx, bookingId, now) => {
          await tx.holds.releaseBySource(ownerId, 'POLL', poll.id, now);
          await tx.finalizePoll(poll.id, { optionId: option.id, bookingId, now });
        },
      });

      await cancelJobs(poll.id);
      const attending = new Set(attendees.map((voter) => voter.id));
      await Promise.all(
        poll.voters
          .filter((voter) => !attending.has(voter.id))
          .map((voter) =>
            email({
              kind: 'finalized',
              to: voter.email,
              name: voter.name,
              poll,
              startUtc: option.start,
              endUtc: option.end,
            }),
          ),
      );
      return { poll: detailOf(await owned(ownerId, id)), booking: { uid: confirmation.uid } };
    },

    // --- public ----------------------------------------------------------------------------

    /** `GET /public/polls/:token`. A cancelled poll is gone (410); a finalized one still shows. */
    async view(token: string): Promise<PublicPollView> {
      const poll = await byToken(token);
      if (poll.status === 'CANCELLED') throw pollGone(poll);
      const location = locationOf(poll);
      const options = optionViewOf(poll).map((option) => ({
        ...option,
        voters: poll.showVoterNames
          ? poll.voters.flatMap((voter) => {
              const vote = voter.votes.find((item) => item.optionId === option.id);
              return vote === undefined ? [] : [{ name: voter.name, choice: vote.choice }];
            })
          : [],
      }));
      const botCheck = botGuard.challengeFor(poll.ownerUsername, botSlugOf(poll.id));
      return {
        title: poll.title,
        description: poll.description,
        hostName: poll.ownerName,
        durationMin: poll.durationMin,
        locationKind: location?.kind ?? null,
        timeZone: poll.timeZone,
        deadline: toIsoUtc(poll.deadline),
        status: poll.status,
        votingOpen: isVotingOpen(poll, clock.now()),
        showVoterNames: poll.showVoterNames,
        options,
        ...(botCheck === null ? {} : { botCheck }),
      };
    },

    /**
     * `POST /public/polls/:token/votes`. One voter per email (D4): an email that already voted
     * gets 409 and a fresh edit link by email (never on screen); an invited email that has not
     * voted yet votes as that invitee. The answer carries the voter's edit link.
     */
    async vote(
      token: string,
      input: VoteCreate,
      { bot, ip }: { bot?: unknown; ip?: string | undefined },
    ): Promise<VoteView> {
      const poll = await byToken(token);
      const now = clock.now();
      if (!isVotingOpen(poll, now)) throw pollGone(poll);
      checkChoices(poll, input.choices);
      await botGuard.check({ bot, username: poll.ownerUsername, slug: botSlugOf(poll.id), ip });
      const editToken = generateToken();
      const editTokenHash = hashToken(editToken);
      const votes = toVoteRecords(input.choices);
      const existing = await polls.findVoterByEmail(poll.id, input.email);

      // An email already on the poll (invited, or voted before) gets its own link by email,
      // never on screen: typing someone's address must not let you vote as them.
      if (existing !== null) {
        await polls.rotateEditToken(existing.id, editTokenHash);
        await email({
          kind: existing.votedAt === null ? 'invite' : 'vote-receipt',
          to: existing.email,
          name: existing.name,
          poll,
          link: editUrl(token, editToken),
        });
        throw new AppError(
          ErrorCode.CONFLICT,
          409,
          'This email is already on the poll. We emailed you a link to vote or change your answers.',
        );
      }
      let voter: PollVoterRecord;
      try {
        voter = await polls.createVoterWithVotes(
          poll.id,
          { name: input.name, email: input.email, editTokenHash },
          votes,
          now,
        );
      } catch (error) {
        if (error instanceof VoterExistsError)
          throw new AppError(
            ErrorCode.CONFLICT,
            409,
            'Someone just voted with this email; check your inbox for your link',
          );
        throw error;
      }

      await email({
        kind: 'vote-receipt',
        to: voter.email,
        name: voter.name,
        poll,
        link: editUrl(token, editToken),
      });
      await notify(poll, voter.name);
      return voteViewOf(voter, token, editToken);
    },

    /** `GET /public/polls/:token/votes/:editToken`: the voter's answers (any status). */
    async ownVote(token: string, editToken: string): Promise<VoteView> {
      const poll = await byToken(token);
      if (poll.status === 'CANCELLED') throw pollGone(poll);
      return voteViewOf(await voterOf(poll, editToken), token, editToken);
    },

    /** `PUT /public/polls/:token/votes/:editToken`: every option again, while voting is open. */
    async updateVote(token: string, editToken: string, input: VoteUpdate): Promise<VoteView> {
      const poll = await byToken(token);
      const now = clock.now();
      if (!isVotingOpen(poll, now)) throw pollGone(poll);
      const voter = await voterOf(poll, editToken);
      checkChoices(poll, input.choices);
      const firstVote = voter.votedAt === null;
      const saved = await polls.replaceVotes(voter.id, toVoteRecords(input.choices), now);
      if (firstVote) await notify(poll, saved.name);
      return voteViewOf(saved, token, editToken);
    },
  };
}

export type PollService = ReturnType<typeof createPollService>;
