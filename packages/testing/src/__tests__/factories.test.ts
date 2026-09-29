import argon2 from 'argon2';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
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

describe('buildUser', () => {
  it('returns unique, valid owner data on every call', () => {
    const first = buildUser();
    const second = buildUser();

    expect(first.email).not.toBe(second.email);
    expect(first.username).not.toBe(second.username);
    expect(first.username).toMatch(/^[a-z0-9-]{3,30}$/);
    expect(first.password.length).toBeGreaterThanOrEqual(12);
  });

  it('applies overrides', () => {
    expect(buildUser({ name: 'Ada' }).name).toBe('Ada');
  });
});

describe('createOwner', () => {
  it('persists an owner whose password verifies against the stored argon2id hash', async () => {
    // Act
    const { user, password } = await createOwner(prisma);

    // Assert
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.role).toBe('OWNER');
    expect(stored.timeZone).toBe('UTC');
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
    expect(await argon2.verify(stored.passwordHash ?? '', password)).toBe(true);
  });

  it('applies overrides, including a custom password', async () => {
    const { user, password } = await createOwner(prisma, {
      username: 'ada',
      password: 'correct horse battery',
      emailVerifiedAt: new Date('2026-01-01T00:00:00Z'),
    });

    expect(user.username).toBe('ada');
    expect(password).toBe('correct horse battery');
    expect(user.emailVerifiedAt?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  it('creates a Google-only owner without a password hash when password is null', async () => {
    const { user, password } = await createOwner(prisma, { password: null, googleSub: 'g-123' });

    expect(user.passwordHash).toBeNull();
    expect(password).toBeNull();
    expect(user.googleSub).toBe('g-123');
  });
});
