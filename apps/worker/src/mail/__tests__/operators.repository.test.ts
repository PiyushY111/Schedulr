import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createOwner, truncateAll } from '@scheduler/testing';

import { createOperatorsRepository } from '../operators.repository';

/** Multi-user (2026-10-16): delivery alerts go to the operator, never to every account. */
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

describe('operators', () => {
  it('lists flagged admins and verified ADMIN_EMAILS accounts, nobody else', async () => {
    const flagged = await createOwner(prisma, { isAdmin: true, email: 'flagged@example.com' });
    const listed = await createOwner(prisma, {
      email: 'ops@example.com',
      emailVerifiedAt: new Date(),
    });
    await createOwner(prisma, { email: 'pending-ops@example.com', emailVerifiedAt: null });
    await createOwner(prisma, { email: 'customer@example.com', emailVerifiedAt: new Date() });

    const operators = await createOperatorsRepository(prisma, [
      'ops@example.com',
      'pending-ops@example.com',
    ]).list();

    expect(operators.map((operator) => operator.id).sort()).toEqual(
      [flagged.user.id, listed.user.id].sort(),
    );
    expect(operators[0]).toEqual({
      id: expect.any(String) as string,
      email: expect.any(String) as string,
      name: expect.any(String) as string,
    });
  });
});
