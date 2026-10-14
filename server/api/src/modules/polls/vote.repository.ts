import type { PollChoice, Prisma } from '@scheduler/db';
import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';
import { dbConstraintOf, translateDbError } from '../../lib/db-errors';
import type { Logger } from '../../lib/logger';

export interface PollVoteRecord {
  optionId: string;
  choice: PollChoice;
}

export interface PollVoterRecord {
  id: string;
  pollId: string;
  name: string;
  email: string;
  invited: boolean;
  votedAt: EpochMs | null;
  votes: PollVoteRecord[];
}

export interface NewPollVoter {
  pollId: string;
  name: string;
  email: string;
  editTokenHash: string;
  invited: boolean;
}

/** D4: one voter row per email per poll (the unique index decided). */
export class VoterExistsError extends Error {
  constructor(options?: ErrorOptions) {
    super('This email already voted on this poll', options);
    this.name = 'VoterExistsError';
  }
}

const VOTER_EMAIL_INDEX = 'poll_voters_poll_id_email_key';

const VOTER_SELECT = {
  id: true,
  pollId: true,
  name: true,
  email: true,
  invited: true,
  votedAt: true,
  votes: { select: { optionId: true, choice: true } },
} as const satisfies Prisma.PollVoterSelect;

type VoterRow = Prisma.PollVoterGetPayload<{ select: typeof VOTER_SELECT }>;

const toRecord = ({ votedAt, ...row }: VoterRow): PollVoterRecord => ({
  ...row,
  votedAt: votedAt === null ? null : fromDbInstant(votedAt),
});

/** The only Prisma caller for poll voters and votes (Phase 11 M0). */
export function createPollVoteRepository(prisma: Database, logger?: Logger) {
  return {
    /** @throws VoterExistsError when the email already has a voter row on this poll */
    async createVoter(voter: NewPollVoter): Promise<PollVoterRecord> {
      try {
        const row = await prisma.pollVoter.create({ data: voter, select: VOTER_SELECT });
        return toRecord(row);
      } catch (error) {
        const translated = translateDbError(error, logger);
        if (dbConstraintOf(translated) === VOTER_EMAIL_INDEX)
          throw new VoterExistsError({ cause: error });
        throw translated;
      }
    },

    /** The voter an edit link belongs to. */
    async findByEditTokenHash(editTokenHash: string): Promise<PollVoterRecord | null> {
      const row = await prisma.pollVoter.findUnique({
        where: { editTokenHash },
        select: VOTER_SELECT,
      });
      return row === null ? null : toRecord(row);
    },

    /** Every voter of a poll with their answers (results grid, finalize). */
    async listForPoll(pollId: string): Promise<PollVoterRecord[]> {
      const rows = await prisma.pollVoter.findMany({
        where: { pollId },
        select: VOTER_SELECT,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      return rows.map(toRecord);
    },

    /**
     * The voter's answers become exactly `votes` (one per option, in one transaction) and
     * `votedAt` moves to `now`. Options must belong to the voter's poll (the service checks).
     */
    async replaceVotes(
      voterId: string,
      votes: readonly PollVoteRecord[],
      now: EpochMs,
    ): Promise<PollVoterRecord> {
      try {
        return await prisma.$transaction(async (tx) => {
          await tx.pollVote.deleteMany({ where: { voterId } });
          await tx.pollVote.createMany({
            data: votes.map(({ optionId, choice }) => ({ voterId, optionId, choice })),
          });
          const row = await tx.pollVoter.update({
            where: { id: voterId },
            data: { votedAt: toDbInstant(now) },
            select: VOTER_SELECT,
          });
          return toRecord(row);
        });
      } catch (error) {
        throw translateDbError(error, logger);
      }
    },
  };
}

export type PollVoteRepository = ReturnType<typeof createPollVoteRepository>;
