import { createHash, randomBytes, randomUUID } from 'node:crypto';

import type {
  Poll,
  PollOption,
  PollVoter,
  Prisma,
  PrismaClient,
  ShareSnippet,
  SingleUseLink,
  SlotHold,
} from '@scheduler/db';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

/** A random token's sha256, like the API stores (the raw token is never needed in DB tests). */
const tokenHash = () => createHash('sha256').update(randomBytes(32)).digest('hex');
/** Looks like a TokenCipher ciphertext; never decrypted by DB tests. */
const fakeCiphertext = () =>
  `v1.${randomBytes(12).toString('base64url')}.x.${randomBytes(16).toString('base64url')}`;

/** A SINGLE_USE link of `eventTypeId`, unused and unrevoked. */
export function createSingleUseLink(
  prisma: PrismaClient,
  { ownerId, eventTypeId }: { ownerId: string; eventTypeId: string },
  overrides: Partial<
    Omit<Prisma.SingleUseLinkUncheckedCreateInput, 'ownerId' | 'eventTypeId'>
  > = {},
): Promise<SingleUseLink> {
  return prisma.singleUseLink.create({
    data: {
      ownerId,
      eventTypeId,
      tokenHash: tokenHash(),
      encryptedToken: fakeCiphertext(),
      ...overrides,
    },
  });
}

export type PollFixture = Partial<
  Omit<Prisma.PollUncheckedCreateInput, 'ownerId' | 'eventTypeId' | 'options'>
> & {
  /** Option starts; each lasts `durationMin`. Defaults to three on Monday 2026-10-05, UTC. */
  optionStarts?: Date[];
};

/** An OPEN poll with its options (positions in the given order). */
export function createPoll(
  prisma: PrismaClient,
  { ownerId, eventTypeId }: { ownerId: string; eventTypeId: string },
  {
    optionStarts = [10, 11, 12].map((hour) => new Date(Date.UTC(2026, 9, 5, hour))),
    ...overrides
  }: PollFixture = {},
): Promise<Poll & { options: PollOption[] }> {
  const durationMin = overrides.durationMin ?? 30;
  return prisma.poll.create({
    data: {
      ownerId,
      eventTypeId,
      title: 'Team sync',
      durationMin,
      timeZone: 'UTC',
      deadline: new Date(Date.UTC(2026, 9, 4, 12)),
      publicTokenHash: tokenHash(),
      encryptedToken: fakeCiphertext(),
      ...overrides,
      options: {
        create: optionStarts.map((startUtc, position) => ({
          startUtc,
          endUtc: new Date(startUtc.getTime() + durationMin * MINUTE_MS),
          position,
        })),
      },
    },
    include: { options: { orderBy: { position: 'asc' } } },
  });
}

/** A self-joined voter with a unique email. */
export function createPollVoter(
  prisma: PrismaClient,
  pollId: string,
  overrides: Partial<Omit<Prisma.PollVoterUncheckedCreateInput, 'pollId'>> = {},
): Promise<PollVoter> {
  const suffix = randomBytes(3).toString('hex');
  return prisma.pollVoter.create({
    data: {
      pollId,
      name: `Voter ${suffix}`,
      email: `voter-${suffix}@example.test`,
      editTokenHash: tokenHash(),
      ...overrides,
    },
  });
}

export type SlotHoldFixture = Partial<
  Omit<Prisma.SlotHoldUncheckedCreateInput, 'ownerId' | 'startUtc'>
> & {
  /** Defaults to Monday 2026-10-05 10:00 UTC; `endUtc` follows `durationMin` (30) unless given. */
  startUtc?: Date;
  durationMin?: number;
};

/** An active POLL hold (a fresh source id unless given), expiring a day after its start. */
export function createSlotHold(
  prisma: PrismaClient,
  ownerId: string,
  {
    startUtc = new Date(Date.UTC(2026, 9, 5, 10)),
    durationMin = 30,
    ...overrides
  }: SlotHoldFixture = {},
): Promise<SlotHold> {
  return prisma.slotHold.create({
    data: {
      ownerId,
      source: 'POLL',
      sourceId: randomUUID(),
      startUtc,
      endUtc: new Date(startUtc.getTime() + durationMin * MINUTE_MS),
      expiresAt: new Date(startUtc.getTime() + 24 * HOUR_MS),
      // The app stamps holds from its own clock (releasedAt too); never mix in the DB clock.
      createdAt: new Date(),
      ...overrides,
    },
  });
}

/** A snippet with three 30-minute slots on Monday 2026-10-05, UTC, expiring after 7 days. */
export function createShareSnippet(
  prisma: PrismaClient,
  { ownerId, eventTypeId }: { ownerId: string; eventTypeId: string },
  overrides: Partial<Omit<Prisma.ShareSnippetUncheckedCreateInput, 'ownerId' | 'eventTypeId'>> = {},
): Promise<ShareSnippet> {
  const slots = [10, 11, 12].map((hour) => ({
    startUtc: new Date(Date.UTC(2026, 9, 5, hour)).toISOString(),
    endUtc: new Date(Date.UTC(2026, 9, 5, hour, 30)).toISOString(),
    durationMin: 30,
  }));
  return prisma.shareSnippet.create({
    data: {
      ownerId,
      eventTypeId,
      slots,
      timeZone: 'UTC',
      expiresAt: new Date(Date.UTC(2026, 9, 12)),
      ...overrides,
    },
  });
}

/** A HIDDEN, ONE_OFF event type (Phase 11 D1) with default settings. */
export async function createHiddenEventType(
  prisma: PrismaClient,
  ownerId: string,
  overrides: Partial<Omit<Prisma.EventTypeUncheckedCreateInput, 'ownerId'>> = {},
) {
  const last = await prisma.eventType.aggregate({ where: { ownerId }, _max: { position: true } });
  return prisma.eventType.create({
    data: {
      ownerId,
      slug: `hidden-${randomBytes(12).toString('hex')}`,
      title: 'One-off meeting',
      durations: [45],
      defaultDuration: 45,
      kind: 'ONE_OFF',
      visibility: 'HIDDEN',
      position: (last._max.position ?? -1) + 1,
      ...overrides,
      settings: { create: {} },
    },
  });
}
