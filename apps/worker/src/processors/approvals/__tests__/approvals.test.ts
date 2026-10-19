import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { PrismaClient } from '@scheduler/db';
import {
  createAttendee,
  createBooking,
  createEventType,
  createOwner,
  truncateAll,
} from '@scheduler/testing';

import { getTestPrisma } from '../../../__tests__/helpers';
import { createApprovalJobs } from '../approvals';
import { createApprovalsRepository } from '../approvals.repository';

/** Phase 12 M2: the expiry job and the sweep that recovers lost jobs (real database). */
const NOW = Date.UTC(2026, 9, 5, 8);
let prisma: PrismaClient;
let hostId: string;
let eventTypeId: string;

beforeAll(() => {
  prisma = getTestPrisma();
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
  ({
    user: { id: hostId },
  } = await createOwner(prisma));
  ({ id: eventTypeId } = await createEventType(prisma, hostId));
});

const jobs = () =>
  createApprovalJobs({ repository: createApprovalsRepository(prisma), clock: { now: () => NOW } });

const request = (hour: number, expiresAt: number) =>
  createBooking(
    prisma,
    { hostId, eventTypeId },
    {
      startUtc: new Date(Date.UTC(2026, 9, 5, hour)),
      status: 'PENDING',
      approvalExpiresAt: new Date(expiresAt),
    },
  );

describe('approval-expire', () => {
  it('expires a pending request and writes its booking.declined', async () => {
    const booking = await request(10, NOW - 1);

    expect(await jobs().expire({ bookingId: booking.id })).toEqual({ status: 'expired' });

    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe(
      'EXPIRED',
    );
    expect((await prisma.domainEvent.findFirstOrThrow()).payload).toMatchObject({
      reason: 'EXPIRED',
    });
  });

  it('leaves a request the owner already decided alone', async () => {
    const booking = await request(10, NOW - 1);
    await prisma.booking.update({
      where: { id: booking.id },
      data: { status: 'CONFIRMED', decidedAt: new Date(NOW), decidedBy: 'owner' },
    });

    expect(await jobs().expire({ bookingId: booking.id })).toEqual({ status: 'decided' });
    expect(await prisma.domainEvent.count()).toBe(0);
  });
});

describe('approval-sweep (after Redis lost the jobs)', () => {
  it('expires every overdue request and attendee, and nothing that still has time', async () => {
    await request(10, NOW - 60_000);
    const fresh = await request(11, NOW + 60_000);
    const session = await createBooking(
      prisma,
      { hostId, eventTypeId },
      {
        startUtc: new Date(Date.UTC(2026, 9, 5, 13)),
        seatLimit: 5,
        seatsTaken: 1,
        status: 'PENDING',
        approvalExpiresAt: new Date(NOW - 1),
      },
    );
    await createAttendee(prisma, session.id, {
      status: 'PENDING',
      approvalExpiresAt: new Date(NOW - 1),
    });

    expect(await jobs().sweep()).toEqual({ expired: 2 });

    expect((await prisma.booking.findUniqueOrThrow({ where: { id: fresh.id } })).status).toBe(
      'PENDING',
    );
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: session.id } })).toMatchObject({
      status: 'EXPIRED',
      seatsTaken: 0,
    });
    expect(await jobs().sweep()).toEqual({ expired: 0 });
  });
});
