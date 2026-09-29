import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { createOwner, truncateAll } from '@scheduler/testing';

import { hashToken } from '../../../lib/tokens';
import { createVerificationTokenRepository } from '../verification-token.repository';
import { createVerificationService } from '../verification.service';

let prisma: PrismaClient;
let userId: string;
const service = () => createVerificationService(createVerificationTokenRepository(prisma));

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await truncateAll(prisma);
  ({
    user: { id: userId },
  } = await createOwner(prisma));
});

describe('issue', () => {
  it('returns the raw token once and stores only its hash, with the purpose TTL', async () => {
    // Act
    const { token, tokenId, expiresAt } = await service().issue(userId, 'PASSWORD_RESET');

    // Assert
    const row = await prisma.verificationToken.findUniqueOrThrow({ where: { id: tokenId } });
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(row.tokenHash).toBe(hashToken(token));
    expect(row.purpose).toBe('PASSWORD_RESET');
    expect(expiresAt.getTime() - row.createdAt.getTime()).toBeCloseTo(30 * 60_000, -4);
    const everything = JSON.stringify(await prisma.verificationToken.findMany());
    expect(everything).not.toContain(token);
  });

  it('invalidates outstanding tokens of the same purpose only', async () => {
    const firstVerify = await service().issue(userId, 'EMAIL_VERIFY');
    const reset = await service().issue(userId, 'PASSWORD_RESET');

    await service().issue(userId, 'EMAIL_VERIFY');

    expect(await service().verifyEmail(firstVerify.token)).toBeNull();
    const resetRow = await prisma.verificationToken.findUniqueOrThrow({
      where: { id: reset.tokenId },
    });
    expect(resetRow.usedAt).toBeNull();
  });

  it('stores the new address for EMAIL_CHANGE', async () => {
    const { tokenId } = await service().issue(userId, 'EMAIL_CHANGE', {
      newEmail: 'new@example.com',
    });

    const row = await prisma.verificationToken.findUniqueOrThrow({ where: { id: tokenId } });
    expect(row.newEmail).toBe('new@example.com');
  });
});

describe('verifyEmail', () => {
  it('marks the email verified once, then rejects reuse', async () => {
    const { token } = await service().issue(userId, 'EMAIL_VERIFY');

    const first = await service().verifyEmail(token);
    const second = await service().verifyEmail(token);

    expect(first?.emailVerifiedAt).toBeInstanceOf(Date);
    expect(second).toBeNull();
  });

  it('rejects an expired token', async () => {
    const { token, tokenId } = await service().issue(userId, 'EMAIL_VERIFY');
    await prisma.verificationToken.update({
      where: { id: tokenId },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });

    expect(await service().verifyEmail(token)).toBeNull();
  });

  it('rejects a token issued for another purpose', async () => {
    const { token } = await service().issue(userId, 'PASSWORD_RESET');

    expect(await service().verifyEmail(token)).toBeNull();
  });

  it('lets exactly one of 20 concurrent consumes succeed', async () => {
    const { token } = await service().issue(userId, 'EMAIL_VERIFY');

    const results = await Promise.all(
      Array.from({ length: 20 }, () => service().verifyEmail(token)),
    );

    expect(results.filter((user) => user !== null)).toHaveLength(1);
  });
});

describe('resetPassword', () => {
  it('replaces the hash and revokes every session in the same step as consuming', async () => {
    const { token } = await service().issue(userId, 'PASSWORD_RESET');
    const expiresAt = new Date(Date.now() + 60_000);
    await prisma.session.create({ data: { userId, tokenHash: 's'.repeat(64), expiresAt } });

    const result = await service().resetPassword(token, 'new-hash');

    expect(result?.user.passwordHash).toBe('new-hash');
    expect(result?.user.passwordChangedAt).toBeInstanceOf(Date);
    expect(result?.revokedSessionHashes).toEqual(['s'.repeat(64)]);
    expect(await prisma.session.count({ where: { revokedAt: null } })).toBe(0);
    expect(await service().resetPassword(token, 'other-hash')).toBeNull();
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(stored.passwordHash).toBe('new-hash');
  });
});
