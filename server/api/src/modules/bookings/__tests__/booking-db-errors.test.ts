import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createBooking, createEventType, createOwner, truncateAll } from '@scheduler/testing';

import { ValidationError } from '../../../lib/errors';
import {
  IdempotencyConflictError,
  SlotTakenError,
  translateBookingWriteError,
} from '../booking-db-errors';

let prisma: PrismaClient;
let ids: { hostId: string; eventTypeId: string };

const at = (time: string) => new Date(`2026-10-05T${time}:00Z`);
const failureOf = async (write: Promise<unknown>) =>
  write.then(
    () => undefined,
    (error: unknown) => translateBookingWriteError(error),
  );

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
  const { user } = await createOwner(prisma);
  const eventType = await createEventType(prisma, user.id);
  ids = { hostId: user.id, eventTypeId: eventType.id };
});

describe('translateBookingWriteError', () => {
  it('maps an overlapping booking (23P01) to SlotTakenError', async () => {
    await createBooking(prisma, ids, { startUtc: at('10:00') });

    expect(await failureOf(createBooking(prisma, ids, { startUtc: at('10:15') }))).toBeInstanceOf(
      SlotTakenError,
    );
  });

  it('maps a reused idempotency key (23505) to IdempotencyConflictError', async () => {
    await createBooking(prisma, ids, {
      startUtc: at('10:00'),
      idempotencyKey: 'k',
      requestHash: 'h',
    });

    expect(
      await failureOf(
        createBooking(prisma, ids, {
          startUtc: at('12:00'),
          idempotencyKey: 'k',
          requestHash: 'h',
        }),
      ),
    ).toBeInstanceOf(IdempotencyConflictError);
  });

  it('leaves other failures to the generic mapping', async () => {
    expect(
      await failureOf(createBooking(prisma, ids, { startUtc: at('10:00'), endUtc: at('09:00') })),
    ).toBeInstanceOf(ValidationError);
    const plain = new Error('boom');
    expect(translateBookingWriteError(plain)).toBe(plain);
  });
});
