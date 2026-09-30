import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient, Prisma } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';

import { truncateAll } from '../db';
import { buildUser, createOwner } from '../factories';

let prisma: PrismaClient;

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
});

const insertUser = (overrides: Partial<Prisma.UserCreateInput> = {}) => {
  const { password: _password, ...data } = buildUser();
  return prisma.user.create({ data: { ...data, ...overrides } });
};

async function sqlStateOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      const meta = error.meta as { driverAdapterError?: { cause?: { originalCode?: string } } };
      return meta.driverAdapterError?.cause?.originalCode ?? error.code;
    }
    throw error;
  }
  return undefined;
}

const CHECK_VIOLATION = '23514';

describe('single owner', () => {
  it('rejects a second OWNER with a unique violation (P2002)', async () => {
    // Arrange
    await insertUser();

    // Act
    const second = insertUser();

    // Assert
    await expect(second).rejects.toMatchObject({ code: 'P2002' });
    expect(await prisma.user.count()).toBe(1);
  });

  it('lets exactly one of two concurrent owner inserts win', async () => {
    const results = await Promise.allSettled([insertUser(), insertUser()]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await prisma.user.count()).toBe(1);
  });
});

describe('username format', () => {
  it.each(['abc', 'a-b', 'jane-doe-99', 'a'.repeat(30)])('accepts %j', async (username) => {
    await expect(insertUser({ username })).resolves.toMatchObject({ username });
  });

  it.each([
    ['a leading hyphen', '-ab'],
    ['a trailing hyphen', 'ab-'],
    ['a double hyphen', 'a--b'],
    ['upper case (the app lowercases first)', 'AB1'],
    ['fewer than 3 characters', 'ab'],
    ['more than 30 characters', 'a'.repeat(31)],
    ['an underscore', 'a_b'],
  ])('rejects %s', async (_label, username) => {
    expect(await sqlStateOf(insertUser({ username }))).toBe(CHECK_VIOLATION);
  });
});

describe('case-insensitive identity (citext)', () => {
  it('finds a user by email regardless of case', async () => {
    const owner = await insertUser({ email: 'Jane@Example.com' });

    const found = await prisma.user.findUnique({ where: { email: 'jane@example.COM' } });

    expect(found?.id).toBe(owner.id);
  });
});

describe('cascade', () => {
  it('deletes sessions and verification tokens with their user', async () => {
    const { user } = await createOwner(prisma);
    const expiresAt = new Date(Date.now() + 60_000);
    await prisma.session.create({
      data: { userId: user.id, tokenHash: 'a'.repeat(64), expiresAt },
    });
    await prisma.verificationToken.create({
      data: { userId: user.id, purpose: 'EMAIL_VERIFY', tokenHash: 'b'.repeat(64), expiresAt },
    });

    await prisma.user.delete({ where: { id: user.id } });

    expect(await prisma.session.count()).toBe(0);
    expect(await prisma.verificationToken.count()).toBe(0);
  });
});
