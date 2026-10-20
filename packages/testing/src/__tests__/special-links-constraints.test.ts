import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';

import { truncateAll } from '../db';
import { createOwner } from '../factories';
import { createBooking } from '../factories/booking';
import { createEventType } from '../factories/scheduling';
import {
  createHiddenEventType,
  createPoll,
  createPollVoter,
  createShareSnippet,
  createSingleUseLink,
  createSlotHold,
} from '../factories/special-links';

import { CHECK, EXCLUSION, sqlState, UNIQUE } from './sql-state';

/** Phase 11 M0: the rules that make misuse impossible at the database level. */

let prisma: PrismaClient;
let ownerId: string;
let eventTypeId: string;

const at = (time: string) => new Date(`2026-10-05T${time}:00Z`);

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
  ({
    user: { id: ownerId },
  } = await createOwner(prisma));
  ({ id: eventTypeId } = await createEventType(prisma, ownerId));
});

describe('slot_holds', () => {
  const hold = (time: string, overrides: Parameters<typeof createSlotHold>[2] = {}) =>
    createSlotHold(prisma, ownerId, { startUtc: at(time), ...overrides });

  it('rejects an empty or inverted range', async () => {
    expect(await sqlState(hold('10:00', { endUtc: at('10:00') }))).toBe(CHECK);
    expect(await sqlState(hold('10:00', { endUtc: at('09:00') }))).toBe(CHECK);
  });

  it('rejects overlapping active holds of one source', async () => {
    const first = await hold('10:00');

    expect(await sqlState(hold('10:15', { sourceId: first.sourceId }))).toBe(EXCLUSION);
    expect(await sqlState(hold('10:30', { sourceId: first.sourceId }))).toBeUndefined();
  });

  it('allows the same time again once the earlier hold is released', async () => {
    // One instant for both: the factory's own createdAt can land a millisecond after releasedAt.
    const now = new Date();
    const first = await hold('10:00', { createdAt: now, releasedAt: now });

    expect(await sqlState(hold('10:00', { sourceId: first.sourceId }))).toBeUndefined();
  });

  it('leaves holds of different sources to the service (no constraint across sources)', async () => {
    await hold('10:00');

    expect(await sqlState(hold('10:00'))).toBeUndefined();
  });

  it('has the partial index the slots query uses', async () => {
    const [row] = await prisma.$queryRaw<{ definition: string }[]>`
      SELECT indexdef AS definition FROM pg_indexes WHERE indexname = 'slot_holds_owner_active'`;

    expect(row?.definition).toContain('(owner_id, expires_at)');
    expect(row?.definition).toContain('WHERE (released_at IS NULL)');
  });
});

describe('single_use_links', () => {
  const link = (overrides: Parameters<typeof createSingleUseLink>[2] = {}) =>
    createSingleUseLink(prisma, { ownerId, eventTypeId }, overrides);

  it('rejects a date range that ends before it starts', async () => {
    const dateFrom = new Date('2026-10-10T00:00:00Z');

    expect(await sqlState(link({ dateFrom, dateTo: new Date('2026-10-09T00:00:00Z') }))).toBe(
      CHECK,
    );
    expect(await sqlState(link({ dateFrom, dateTo: dateFrom }))).toBeUndefined();
  });

  it('is used exactly when it has its booking', async () => {
    const booking = await createBooking(prisma, { hostId: ownerId, eventTypeId });

    expect(await sqlState(link({ usedAt: new Date() }))).toBe(CHECK);
    expect(await sqlState(link({ bookingId: booking.id }))).toBe(CHECK);
    expect(await sqlState(link({ usedAt: new Date(), bookingId: booking.id }))).toBeUndefined();
  });

  it('lets one booking use one link only', async () => {
    const booking = await createBooking(prisma, { hostId: ownerId, eventTypeId });
    await link({ usedAt: new Date(), bookingId: booking.id });

    expect(await sqlState(link({ usedAt: new Date(), bookingId: booking.id }))).toBe(UNIQUE);
  });

  it('keeps windows to one-off links', async () => {
    const windows = [{ startUtc: '2026-10-05T10:00:00Z', endUtc: '2026-10-05T12:00:00Z' }];

    expect(await sqlState(link({ windows }))).toBe(CHECK);
    expect(await sqlState(link({ kind: 'ONE_OFF', windows }))).toBeUndefined();
  });
});

describe('polls', () => {
  it('rejects an option that ends before it starts, and two options at one time', async () => {
    const poll = await createPoll(prisma, { ownerId, eventTypeId });

    expect(
      await sqlState(
        prisma.pollOption.create({
          data: { pollId: poll.id, startUtc: at('15:00'), endUtc: at('14:00'), position: 9 },
        }),
      ),
    ).toBe(CHECK);
    expect(
      await sqlState(
        prisma.pollOption.create({
          data: { pollId: poll.id, startUtc: at('10:00'), endUtc: at('10:30'), position: 9 },
        }),
      ),
    ).toBe(UNIQUE);
  });

  it('is FINALIZED exactly when it names its option and booking', async () => {
    const poll = await createPoll(prisma, { ownerId, eventTypeId });
    const booking = await createBooking(prisma, { hostId: ownerId, eventTypeId });
    const finalize = (data: Parameters<typeof prisma.poll.update>[0]['data']) =>
      prisma.poll.update({ where: { id: poll.id }, data });

    expect(await sqlState(finalize({ status: 'FINALIZED', closedAt: new Date() }))).toBe(CHECK);
    expect(
      await sqlState(
        finalize({
          status: 'FINALIZED',
          closedAt: new Date(),
          finalizedOptionId: poll.options[0]?.id ?? null,
          bookingId: booking.id,
        }),
      ),
    ).toBeUndefined();
  });

  it('records when a poll stopped being open', async () => {
    const poll = await createPoll(prisma, { ownerId, eventTypeId });

    expect(
      await sqlState(prisma.poll.update({ where: { id: poll.id }, data: { status: 'CLOSED' } })),
    ).toBe(CHECK);
  });

  it('keeps one voter per email per poll, case-insensitively', async () => {
    const poll = await createPoll(prisma, { ownerId, eventTypeId });
    await createPollVoter(prisma, poll.id, { email: 'Priya@Example.test' });

    expect(await sqlState(createPollVoter(prisma, poll.id, { email: 'priya@example.test' }))).toBe(
      UNIQUE,
    );
  });

  it('removes options, voters and votes with the poll', async () => {
    const poll = await createPoll(prisma, { ownerId, eventTypeId });
    const voter = await createPollVoter(prisma, poll.id);
    await prisma.pollVote.create({
      data: { voterId: voter.id, optionId: poll.options[0]?.id ?? '', choice: 'YES' },
    });

    await prisma.poll.delete({ where: { id: poll.id } });

    expect(await prisma.pollOption.count()).toBe(0);
    expect(await prisma.pollVoter.count()).toBe(0);
    expect(await prisma.pollVote.count()).toBe(0);
  });
});

describe('share_snippets', () => {
  it('holds 3 to 5 slots as a JSON array', async () => {
    const two = [1, 2].map(() => ({ startUtc: 'x', endUtc: 'y', durationMin: 30 }));

    expect(
      await sqlState(createShareSnippet(prisma, { ownerId, eventTypeId }, { slots: two })),
    ).toBe(CHECK);
    expect(await sqlState(createShareSnippet(prisma, { ownerId, eventTypeId }))).toBeUndefined();
  });
});

describe('hidden event types (D1)', () => {
  it('never take a slug the owner might want', async () => {
    const hidden = await createHiddenEventType(prisma, ownerId, { slug: 'intro' });

    expect(hidden.visibility).toBe('HIDDEN');
    expect(await sqlState(createEventType(prisma, ownerId, { slug: 'intro' }))).toBeUndefined();
  });

  it('keep ONE_OFF event types hidden', async () => {
    expect(await sqlState(createEventType(prisma, ownerId, { kind: 'ONE_OFF' }))).toBe(CHECK);
  });
});
