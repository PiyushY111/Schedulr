import { createHash, randomBytes } from 'node:crypto';

import type { PollEmailPayload } from '@scheduler/jobs';
import {
  formatSlotTime,
  fromIsoUtc,
  localDateOf,
  parseZone,
  toIsoUtc,
} from '@scheduler/scheduling';
import { bestOptionIdOf } from '@scheduler/shared';
import type { PollChoice } from '@scheduler/shared';
import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../../lib/clock';

export interface LifecyclePoll {
  id: string;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  title: string;
  status: 'OPEN' | 'CLOSED' | 'FINALIZED' | 'CANCELLED';
  deadline: number;
  remindedAt: number | null;
  timeZone: string;
  /** TokenCipher ciphertext of the public token (AAD `poll:<id>:token`, as the API writes it). */
  encryptedToken: string;
  options: { id: string; start: number; end: number }[];
  voters: {
    id: string;
    name: string;
    email: string;
    invited: boolean;
    votedAt: number | null;
    votes: { optionId: string; choice: PollChoice }[];
  }[];
}

export interface PollLifecycleRepository {
  findPoll: (pollId: string) => Promise<LifecyclePoll | null>;
  /** Sets `remindedAt` if still unset on an OPEN poll; false when another run got there first. */
  claimReminder: (pollId: string, now: number) => Promise<boolean>;
  rotateEditToken: (voterId: string, editTokenHash: string) => Promise<void>;
  /** OPEN → CLOSED when the deadline has passed; false when it was not (any more) open. */
  close: (pollId: string, now: number) => Promise<boolean>;
  /** Releases the poll's live holds; returns how many. */
  releaseHolds: (ownerId: string, pollId: string, now: number) => Promise<number>;
  openPolls: () => Promise<{ id: string; deadline: number }[]>;
}

export interface PollLifecycleDeps {
  repository: PollLifecycleRepository;
  cipher: Pick<TokenCipher, 'decrypt'>;
  clock: Clock;
  webUrl: string;
  /** Stores one poll email (engine `sendEmail` through the poll mapping); `dedupeKey` per message. */
  sendEmail: (payload: PollEmailPayload, dedupeKey: string) => Promise<unknown>;
  /** Owner push (alert kind). */
  push: (ownerId: string, alert: { key: string; title: string; body: string }) => Promise<unknown>;
  /** `invalidateAvailability` for the owner. */
  invalidate: (ownerId: string) => Promise<unknown>;
  /** `schedulePollJobs` for one open poll (reconcile). */
  scheduleJobs: (pollId: string, deadline: number) => Promise<unknown>;
  logger: { info(obj: object, msg: string): void; warn(obj: object, msg: string): void };
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

/** "1 of 3 voted; 2026-10-20 09:00 leads with 1 yes and 0 if needed." */
function summaryOf(poll: LifecyclePoll): string {
  const zone = parseZone(poll.timeZone);
  const voted = poll.voters.filter((voter) => voter.votedAt !== null).length;
  const options = poll.options.map((option) => {
    const counts = { yes: 0, ifNeeded: 0, no: 0 };
    for (const voter of poll.voters) {
      const choice = voter.votes.find((vote) => vote.optionId === option.id)?.choice;
      if (choice === 'YES') counts.yes += 1;
      else if (choice === 'IF_NEEDED') counts.ifNeeded += 1;
      else if (choice === 'NO') counts.no += 1;
    }
    return { id: option.id, startUtc: toIsoUtc(option.start), counts };
  });
  const head = `${String(voted)} of ${String(poll.voters.length)} voted`;
  const best = options.find((option) => option.id === bestOptionIdOf(options));
  if (voted === 0 || best === undefined) return `${head}.`;
  const when = `${localDateOf(fromIsoUtc(best.startUtc), zone)} ${formatSlotTime(best.startUtc, zone, false, 'en-GB')}`;
  return `${head}; ${when} (${poll.timeZone}) leads with ${String(best.counts.yes)} yes and ${String(best.counts.ifNeeded)} if needed.`;
}

/**
 * Phase 11 M5 poll lifecycle: the reminder a day before the deadline, the close at it, and the
 * reconcile that restores both after a Redis loss. Every step re-reads the poll, so a job that
 * fires late or twice does the right thing (or nothing).
 */
export function createPollLifecycle(deps: PollLifecycleDeps) {
  const { repository, clock, logger } = deps;
  const base = deps.webUrl.replace(/\/$/, '');
  const ownerLink = (poll: LifecyclePoll) => `${base}/app/polls/${poll.id}`;

  const fieldsOf = (poll: LifecyclePoll, name: string) => ({
    name,
    pollTitle: poll.title,
    hostName: poll.ownerName,
    deadline: toIsoUtc(poll.deadline),
    timeZone: poll.timeZone,
  });

  async function close(pollId: string) {
    const now = clock.now();
    const poll = await repository.findPoll(pollId);
    if (poll?.status !== 'OPEN' || poll.deadline > now) return { closed: false };
    if (!(await repository.close(poll.id, now))) return { closed: false };
    const released = await repository.releaseHolds(poll.ownerId, poll.id, now);
    await deps.invalidate(poll.ownerId);
    const summary = summaryOf(poll);
    await deps.sendEmail(
      {
        kind: 'owner-closed',
        to: poll.ownerEmail,
        data: { ...fieldsOf(poll, poll.ownerName), summary, link: ownerLink(poll) },
      },
      `poll-closed_${poll.id}`,
    );
    await deps.push(poll.ownerId, {
      key: `poll-closed:${poll.id}`,
      title: `Voting closed: ${poll.title}`,
      body: summary,
    });
    logger.info({ pollId, released }, 'Poll closed at its deadline');
    return { closed: true, released };
  }

  return {
    /** `poll-reminder`: once per poll (claimed in the database), only while it is open. */
    async remind(pollId: string) {
      const now = clock.now();
      const poll = await repository.findPoll(pollId);
      if (poll?.status !== 'OPEN' || poll.deadline <= now) return { reminded: 0 };
      if (!(await repository.claimReminder(poll.id, now))) return { reminded: 0 };
      const pollToken = deps.cipher.decrypt(poll.encryptedToken, `poll:${poll.id}:token`);
      const silent = poll.voters.filter((voter) => voter.invited && voter.votedAt === null);
      for (const voter of silent) {
        // Only hashes are stored: a reminder carries a fresh link (the old one stops working).
        const token = newToken();
        await repository.rotateEditToken(voter.id, sha256(token));
        await deps.sendEmail(
          {
            kind: 'reminder',
            to: voter.email,
            data: { ...fieldsOf(poll, voter.name), link: `${base}/p/${pollToken}/v/${token}` },
          },
          `poll-reminder_${voter.id}`,
        );
      }
      const summary = summaryOf(poll);
      await deps.sendEmail(
        {
          kind: 'owner-closing',
          to: poll.ownerEmail,
          data: { ...fieldsOf(poll, poll.ownerName), summary, link: ownerLink(poll) },
        },
        `poll-closing_${poll.id}`,
      );
      await deps.push(poll.ownerId, {
        key: `poll-closing:${poll.id}`,
        title: `Voting closes tomorrow: ${poll.title}`,
        body: summary,
      });
      logger.info({ pollId, reminded: silent.length }, 'Poll reminder sent');
      return { reminded: silent.length };
    },

    /** `poll-close`: at the deadline (a moved deadline makes an early job do nothing). */
    close,

    /** `poll-reconcile`: overdue open polls close now; the others get their jobs back. */
    async reconcile() {
      const now = clock.now();
      const open = await repository.openPolls();
      let closed = 0;
      let scheduled = 0;
      for (const poll of open) {
        try {
          if (poll.deadline <= now) {
            if ((await close(poll.id)).closed) closed += 1;
          } else {
            await deps.scheduleJobs(poll.id, poll.deadline);
            scheduled += 1;
          }
        } catch (error) {
          logger.warn({ err: error, pollId: poll.id }, 'Could not reconcile a poll');
        }
      }
      logger.info({ closed, scheduled }, 'Poll jobs reconciled');
      return { closed, scheduled };
    },
  };
}

export type PollLifecycle = ReturnType<typeof createPollLifecycle>;
