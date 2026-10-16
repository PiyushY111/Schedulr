import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createEventType, createOwner, createSchedule, truncateAll } from '@scheduler/testing';

import { dbConstraintOf, translateDbError } from '../db-errors';
import { AppError, ConflictError, ValidationError } from '../errors';

let prisma: PrismaClient;
let ownerId: string;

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
});

async function caught(write: Promise<unknown>): Promise<unknown> {
  try {
    await write;
  } catch (error) {
    return error;
  }
  throw new Error('expected the write to fail');
}

describe('translateDbError', () => {
  it('turns a unique violation into 409 CONFLICT naming the constraint', async () => {
    await createEventType(prisma, ownerId, { slug: 'intro' });
    const error = await caught(createEventType(prisma, ownerId, { slug: 'intro' }));

    const translated = translateDbError(error);

    expect(translated).toBeInstanceOf(ConflictError);
    expect(translated).toMatchObject({ status: 409 });
    expect(dbConstraintOf(translated)).toBe('event_types_owner_slug_active');
    expect(JSON.stringify((translated as AppError).details ?? {})).not.toContain('event_types');
  });

  it('turns an exclusion violation (overlapping rules) into 400 with details.overlap', async () => {
    const error = await caught(
      createSchedule(prisma, ownerId, {
        rules: [
          { weekday: 1, startMinute: 540, endMinute: 720 },
          { weekday: 1, startMinute: 600, endMinute: 780 },
        ],
      }),
    );

    const translated = translateDbError(error);

    expect(translated).toBeInstanceOf(ValidationError);
    expect(translated).toMatchObject({ status: 400, details: { overlap: true } });
  });

  it('turns a check violation into 400 and logs it at error (Zod should have caught it)', async () => {
    const lines: string[] = [];
    const logger = pino({ level: 'error' }, { write: (line: string) => lines.push(line) });
    const error = await caught(
      createEventType(prisma, ownerId, { durations: [15], defaultDuration: 30 }),
    );

    const translated = translateDbError(error, logger);

    expect(translated).toBeInstanceOf(ValidationError);
    expect(dbConstraintOf(translated)).toBe('event_types_default_in_durations');
    expect(lines.join('')).toContain('event_types_default_in_durations');
  });

  it('turns a foreign-key violation into 400', async () => {
    const eventType = await createEventType(prisma, ownerId);
    const error = await caught(
      prisma.eventTypeSettings.update({
        where: { eventTypeId: eventType.id },
        data: { scheduleId: '00000000-0000-4000-8000-000000000000' },
      }),
    );

    const translated = translateDbError(error);

    expect(translated).toBeInstanceOf(ValidationError);
    expect(dbConstraintOf(translated)).toMatch(/schedule/);
  });

  it('returns anything else unchanged', () => {
    const boom = new Error('boom');
    const appError = new AppError('INTERNAL', 500, 'x');

    expect(translateDbError(boom)).toBe(boom);
    expect(translateDbError(appError)).toBe(appError);
    expect(translateDbError('not an error')).toBe('not an error');
    expect(dbConstraintOf(boom)).toBeUndefined();
  });
});
