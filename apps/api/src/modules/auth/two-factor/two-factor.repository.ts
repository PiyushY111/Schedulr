import type { Database } from '../../../lib/db';

import type { StoredRecoveryCode } from './recovery-codes';

export interface TwoFactorState {
  /** Null while 2FA is off. */
  secretEncrypted: string | null;
  enabledAt: Date | null;
}

export interface EnableTwoFactor {
  secretEncrypted: string;
  enabledAt: Date;
  /** The step of the code that confirmed setup: it cannot be used again to sign in. */
  usedStep: number;
  codeHashes: readonly string[];
}

export interface TwoFactorRepository {
  state(userId: string): Promise<TwoFactorState | null>;
  /** False when 2FA was already on (a concurrent enable won). Replaces any old codes. */
  enable(userId: string, input: EnableTwoFactor): Promise<boolean>;
  /**
   * Replay guard in one statement: records `step` only if it is newer than the last accepted one
   * (and 2FA is still on). False means the code was used already.
   */
  claimStep(userId: string, step: number): Promise<boolean>;
  unusedCodes(userId: string): Promise<StoredRecoveryCode[]>;
  /** False when the code was used meanwhile (two requests raced). */
  useCode(codeId: string, at: Date): Promise<boolean>;
  countUnusedCodes(userId: string): Promise<number>;
  replaceCodes(userId: string, codeHashes: readonly string[]): Promise<void>;
  /** Clears the secret, the replay guard and every code. False when 2FA was already off. */
  disable(userId: string): Promise<boolean>;
}

export function createTwoFactorRepository(prisma: Database): TwoFactorRepository {
  const unused = (userId: string) => ({ userId, usedAt: null });

  return {
    async state(userId) {
      const row = await prisma.user.findUnique({
        where: { id: userId },
        select: { totpSecretEncrypted: true, totpEnabledAt: true },
      });
      return row === null
        ? null
        : { secretEncrypted: row.totpSecretEncrypted, enabledAt: row.totpEnabledAt };
    },

    enable: (userId, { secretEncrypted, enabledAt, usedStep, codeHashes }) =>
      prisma.$transaction(async (tx) => {
        const { count } = await tx.user.updateMany({
          where: { id: userId, totpEnabledAt: null },
          data: {
            totpSecretEncrypted: secretEncrypted,
            totpEnabledAt: enabledAt,
            totpLastUsedStep: BigInt(usedStep),
          },
        });
        if (count === 0) return false;
        await tx.recoveryCode.deleteMany({ where: { userId } });
        await tx.recoveryCode.createMany({
          data: codeHashes.map((codeHash) => ({ userId, codeHash })),
        });
        return true;
      }),

    async claimStep(userId, step) {
      const { count } = await prisma.user.updateMany({
        where: {
          id: userId,
          totpEnabledAt: { not: null },
          OR: [{ totpLastUsedStep: null }, { totpLastUsedStep: { lt: BigInt(step) } }],
        },
        data: { totpLastUsedStep: BigInt(step) },
      });
      return count > 0;
    },

    unusedCodes: (userId) =>
      prisma.recoveryCode.findMany({ where: unused(userId), select: { id: true, codeHash: true } }),

    async useCode(codeId, at) {
      const { count } = await prisma.recoveryCode.updateMany({
        where: { id: codeId, usedAt: null },
        data: { usedAt: at },
      });
      return count > 0;
    },

    countUnusedCodes: (userId) => prisma.recoveryCode.count({ where: unused(userId) }),

    async replaceCodes(userId, codeHashes) {
      await prisma.$transaction([
        prisma.recoveryCode.deleteMany({ where: { userId } }),
        prisma.recoveryCode.createMany({
          data: codeHashes.map((codeHash) => ({ userId, codeHash })),
        }),
      ]);
    },

    disable: (userId) =>
      prisma.$transaction(async (tx) => {
        const { count } = await tx.user.updateMany({
          where: { id: userId, totpEnabledAt: { not: null } },
          data: { totpSecretEncrypted: null, totpEnabledAt: null, totpLastUsedStep: null },
        });
        await tx.recoveryCode.deleteMany({ where: { userId } });
        return count > 0;
      }),
  };
}
