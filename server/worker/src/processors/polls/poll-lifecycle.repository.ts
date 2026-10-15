import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';

import type { Database } from '../../lib/db';

import type { LifecyclePoll, PollLifecycleRepository } from './poll-lifecycle';

/** Phase 11 M5: the Prisma side of the poll reminder, close and reconcile jobs. */
export function createPollLifecycleRepository(prisma: Database): PollLifecycleRepository {
  return {
    async findPoll(pollId) {
      const row = await prisma.poll.findUnique({
        where: { id: pollId },
        select: {
          id: true,
          ownerId: true,
          title: true,
          status: true,
          deadline: true,
          remindedAt: true,
          timeZone: true,
          encryptedToken: true,
          owner: { select: { name: true, email: true } },
          options: {
            select: { id: true, startUtc: true, endUtc: true },
            orderBy: { position: 'asc' },
          },
          voters: {
            select: {
              id: true,
              name: true,
              email: true,
              invited: true,
              votedAt: true,
              votes: { select: { optionId: true, choice: true } },
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          },
        },
      });
      if (row === null) return null;
      const poll: LifecyclePoll = {
        id: row.id,
        ownerId: row.ownerId,
        ownerName: row.owner.name,
        ownerEmail: row.owner.email,
        title: row.title,
        status: row.status,
        deadline: fromDbInstant(row.deadline),
        remindedAt: row.remindedAt === null ? null : fromDbInstant(row.remindedAt),
        timeZone: row.timeZone,
        encryptedToken: row.encryptedToken,
        options: row.options.map((option) => ({
          id: option.id,
          start: fromDbInstant(option.startUtc),
          end: fromDbInstant(option.endUtc),
        })),
        voters: row.voters.map((voter) => ({
          ...voter,
          votedAt: voter.votedAt === null ? null : fromDbInstant(voter.votedAt),
        })),
      };
      return poll;
    },

    async claimReminder(pollId, now) {
      const { count } = await prisma.poll.updateMany({
        where: { id: pollId, status: 'OPEN', remindedAt: null },
        data: { remindedAt: toDbInstant(now) },
      });
      return count === 1;
    },

    async rotateEditToken(voterId, editTokenHash) {
      await prisma.pollVoter.update({ where: { id: voterId }, data: { editTokenHash } });
    },

    async close(pollId, now) {
      const at = toDbInstant(now);
      const { count } = await prisma.poll.updateMany({
        where: { id: pollId, status: 'OPEN', deadline: { lte: at } },
        data: { status: 'CLOSED', closedAt: at },
      });
      return count === 1;
    },

    async releaseHolds(ownerId, pollId, now) {
      const at = toDbInstant(now);
      const { count } = await prisma.slotHold.updateMany({
        where: { ownerId, source: 'POLL', sourceId: pollId, releasedAt: null },
        data: { releasedAt: at },
      });
      return count;
    },

    async openPolls() {
      const rows = await prisma.poll.findMany({
        where: { status: 'OPEN' },
        select: { id: true, deadline: true },
      });
      return rows.map((row) => ({ id: row.id, deadline: fromDbInstant(row.deadline) }));
    },
  };
}
