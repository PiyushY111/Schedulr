import { createHash } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EventType, PrismaClient, User } from '@scheduler/db';
import type { SendEmailInput, TemplateKey } from '@scheduler/email-engine';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createTokenCipher,
  DEV_TOKEN_ENCRYPTION_KEY_ID,
  DEV_TOKEN_ENCRYPTION_KEYS,
  parseKeyring,
} from '@scheduler/shared/crypto';
import { createBooking, createEventType, createOwner, truncateAll } from '@scheduler/testing';

import { getTestPrisma } from '../../../__tests__/helpers';
import { createWaitlistJobs } from '../waitlist';
import { createWaitlistJobsRepository } from '../waitlist.repository';

/**
 * Phase 13 M6: a freed time goes to the first one waiting for 30 minutes (held), then to the
 * next; the sweep catches offers whose expiry job Redis lost.
 */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const TEN = '2026-10-05T10:00:00Z';
const MINUTE = 60_000;
const cipher = createTokenCipher(
  parseKeyring(DEV_TOKEN_ENCRYPTION_KEYS, DEV_TOKEN_ENCRYPTION_KEY_ID),
);
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

let prisma: PrismaClient;
let owner: User;
let event: EventType;
let now = NOW;
let sent: SendEmailInput<TemplateKey>[];
let expiries: { entryId: string; expiresAt: number }[];

function jobs() {
  sent = [];
  expiries = [];
  return createWaitlistJobs({
    repository: createWaitlistJobsRepository(prisma),
    sendEmail: vi.fn((input: SendEmailInput<TemplateKey>) => {
      sent.push(input);
      return Promise.resolve({ messageId: 'm', deduped: false, status: 'QUEUED' as const });
    }),
    cipher,
    invalidate: () => Promise.resolve(1),
    scheduleExpiry: (entryId, expiresAt) => {
      expiries.push({ entryId, expiresAt });
      return Promise.resolve();
    },
    clock: { now: () => now },
    webUrl: 'https://app.test',
    logger: { info: () => undefined, warn: () => undefined },
  });
}

async function wait(email: string, position: number, target: 'SLOT' | 'DAY' = 'SLOT') {
  return prisma.waitlistEntry.create({
    data: {
      eventTypeId: event.id,
      targetType: target,
      ...(target === 'SLOT'
        ? { slotStartUtc: new Date(TEN), targetKey: `slot:${TEN}` }
        : { dayLocal: '2026-10-05', targetKey: 'day:2026-10-05' }),
      durationMin: 30,
      timeZone: 'Asia/Kolkata',
      email,
      name: email.split('@')[0] ?? email,
      position,
      leaveTokenHash: sha256(`leave-${email}`),
    },
  });
}

const statusOf = async (id: string) =>
  (await prisma.waitlistEntry.findUniqueOrThrow({ where: { id } })).status;
const liveHolds = () =>
  prisma.slotHold.findMany({ where: { releasedAt: null }, select: { sourceId: true } });
const offer = () => ({ eventTypeId: event.id, slotStartUtc: fromIsoUtc(TEN) });

beforeAll(() => {
  prisma = getTestPrisma();
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  now = NOW;
  await truncateAll(prisma);
  ({ user: owner } = await createOwner(prisma, { name: 'Asha Rao' }));
  event = await createEventType(prisma, owner.id, {
    title: 'Intro call',
    durations: [30],
    settings: { waitlistEnabled: true },
  });
});

describe('offering a freed time', () => {
  it('goes to the first one waiting, held for 30 minutes, with a claim link', async () => {
    const first = await wait('sam@example.com', 1);
    const second = await wait('kim@example.com', 2);

    const result = await jobs().offer(offer());

    expect(result).toEqual({ offered: 1 });
    const offered = await prisma.waitlistEntry.findUniqueOrThrow({ where: { id: first.id } });
    expect(offered).toMatchObject({ status: 'OFFERED' });
    expect(offered.offerExpiresAt?.getTime()).toBe(NOW + 30 * MINUTE);
    expect(offered.offeredSlotUtc?.toISOString()).toBe('2026-10-05T10:00:00.000Z');
    expect(await statusOf(second.id)).toBe('WAITING');
    expect(await liveHolds()).toEqual([{ sourceId: first.id }]);
    expect(expiries).toEqual([{ entryId: first.id, expiresAt: NOW + 30 * MINUTE }]);
    const [email] = sent;
    expect(email).toMatchObject({ template: 'waitlist.offer', to: { email: 'sam@example.com' } });
    const claimUrl = (email?.data as { claimUrl: string }).claimUrl;
    const token = claimUrl.split('/w/')[1] ?? '';
    expect(offered.claimTokenHash).toBe(sha256(token));
  });

  it('offers nothing while the time is still taken, and leaves people waiting', async () => {
    const first = await wait('sam@example.com', 1);
    await createBooking(
      prisma,
      { hostId: owner.id, eventTypeId: event.id },
      { startUtc: new Date(TEN) },
    );

    expect(await jobs().offer(offer())).toEqual({ offered: 0 });
    expect(await statusOf(first.id)).toBe('WAITING');
  });

  it('keeps one live offer per time: a second freed signal changes nothing', async () => {
    await wait('sam@example.com', 1);
    const second = await wait('kim@example.com', 2);
    await jobs().offer(offer());

    expect(await jobs().offer(offer())).toEqual({ offered: 0 });
    expect(await statusOf(second.id)).toBe('WAITING');
  });

  it('offers a day’s waiter a time freed that day (in their zone)', async () => {
    const day = await wait('lee@example.com', 1, 'DAY');

    await jobs().offer(offer());

    expect(await statusOf(day.id)).toBe('OFFERED');
  });

  it('offers each freed seat of a group time to the next person, without a hold', async () => {
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: event.id },
      data: { seatLimit: 3 },
    });
    await prisma.eventType.update({ where: { id: event.id }, data: { kind: 'GROUP' } });
    await createBooking(
      prisma,
      { hostId: owner.id, eventTypeId: event.id },
      { startUtc: new Date(TEN), seatLimit: 3, seatsTaken: 1 },
    );
    await wait('a@example.com', 1);
    await wait('b@example.com', 2);
    const third = await wait('c@example.com', 3);

    expect(await jobs().offer(offer())).toEqual({ offered: 2 });
    expect(await statusOf(third.id)).toBe('WAITING');
    expect(await liveHolds()).toEqual([]);
  });

  it('offers to the one entry named, out of line order (a join on an already-free time)', async () => {
    const first = await wait('sam@example.com', 1);
    const second = await wait('kim@example.com', 2);

    const result = await jobs().offer({ ...offer(), entryId: second.id });

    expect(result).toEqual({ offered: 1 });
    expect(await statusOf(second.id)).toBe('OFFERED');
    expect(await statusOf(first.id)).toBe('WAITING');
  });

  it('offers nothing once the waitlist is off, or for a multi-host event', async () => {
    const first = await wait('sam@example.com', 1);
    await prisma.eventTypeSettings.update({
      where: { eventTypeId: event.id },
      data: { waitlistEnabled: false },
    });
    expect(await jobs().offer(offer())).toEqual({ offered: 0 });

    await prisma.eventTypeSettings.update({
      where: { eventTypeId: event.id },
      data: { waitlistEnabled: true },
    });
    await prisma.eventType.update({ where: { id: event.id }, data: { kind: 'ROUND_ROBIN' } });
    expect(await jobs().offer(offer())).toEqual({ offered: 0 });
    expect(await statusOf(first.id)).toBe('WAITING');
  });
});

describe('expiry', () => {
  it('passes an unclaimed offer to the next person after 30 minutes, moving the hold', async () => {
    const first = await wait('sam@example.com', 1);
    const second = await wait('kim@example.com', 2);
    const waitlist = jobs();
    await waitlist.offer(offer());

    now = NOW + 30 * MINUTE;
    await waitlist.expire({ entryId: first.id });

    expect(await statusOf(first.id)).toBe('EXPIRED');
    expect(await statusOf(second.id)).toBe('OFFERED');
    expect(await liveHolds()).toEqual([{ sourceId: second.id }]);
    expect(sent.map((email) => [email.template, email.to.email])).toEqual([
      ['waitlist.offer', 'sam@example.com'],
      ['waitlist.expired', 'sam@example.com'],
      ['waitlist.offer', 'kim@example.com'],
    ]);
  });

  it('does nothing before the window ends, or for a claimed offer', async () => {
    const first = await wait('sam@example.com', 1);
    const waitlist = jobs();
    await waitlist.offer(offer());

    now = NOW + 29 * MINUTE;
    expect(await waitlist.expire({ entryId: first.id })).toEqual({ expired: false });
    await prisma.waitlistEntry.update({ where: { id: first.id }, data: { status: 'CLAIMED' } });
    now = NOW + 31 * MINUTE;
    expect(await waitlist.expire({ entryId: first.id })).toEqual({ expired: false });
  });

  it('the sweep recovers offers whose expiry job was lost (Redis flushed mid-offer)', async () => {
    const first = await wait('sam@example.com', 1);
    const second = await wait('kim@example.com', 2);
    await jobs().offer(offer());
    // No expiry job ran: Redis lost it. 40 minutes later the sweep finds the offer.
    now = NOW + 40 * MINUTE;

    const result = await jobs().sweep();

    expect(result).toEqual({ expired: 1 });
    expect(await statusOf(first.id)).toBe('EXPIRED');
    expect(await statusOf(second.id)).toBe('OFFERED');
  });
});

describe('the "joined" email', () => {
  it('says where in line, with the leave link', async () => {
    await wait('sam@example.com', 1);
    const entry = await wait('kim@example.com', 2);

    await jobs().joined({
      entryId: entry.id,
      leave: cipher.encrypt('leave-token', `waitlist:${entry.id}:leave`),
    });

    expect(sent[0]).toMatchObject({
      template: 'waitlist.joined',
      to: { email: 'kim@example.com' },
      data: {
        position: 2,
        leaveUrl: 'https://app.test/waitlist/leave/leave-token',
        target: { type: 'SLOT', startUtc: TEN, endUtc: '2026-10-05T10:30:00Z' },
      },
    });
  });

  it('names the day for someone waiting for any time that day', async () => {
    const entry = await wait('lee@example.com', 1, 'DAY');

    await jobs().joined({
      entryId: entry.id,
      leave: cipher.encrypt('leave-token', `waitlist:${entry.id}:leave`),
    });

    expect(sent[0]?.data).toMatchObject({ target: { type: 'DAY', date: '2026-10-05' } });
  });

  it('sends nothing for an entry that no longer exists', async () => {
    const entry = await wait('kim@example.com', 1);
    const leave = cipher.encrypt('leave-token', `waitlist:${entry.id}:leave`);
    await prisma.waitlistEntry.delete({ where: { id: entry.id } });

    expect(await jobs().joined({ entryId: entry.id, leave })).toEqual({ sent: false });
    expect(sent).toEqual([]);
  });
});
