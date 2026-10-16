import type { Database } from '../../lib/db';
import { UniqueViolationError, withUniqueViolations } from '../auth/user.repository';
import type { UserRecord } from '../auth/user.repository';

export type TokenPurpose = 'EMAIL_VERIFY' | 'PASSWORD_RESET' | 'EMAIL_CHANGE';

export interface NewVerificationToken {
  userId: string;
  purpose: TokenPurpose;
  tokenHash: string;
  expiresAt: Date;
  newEmail?: string | undefined;
}

export interface PasswordResetResult {
  user: UserRecord;
  /** Sessions revoked in the same transaction; their cache entries must be dropped. */
  revokedSessionHashes: string[];
}

export type EmailChangeResult =
  | { status: 'changed'; user: UserRecord; previousEmail: string }
  | { status: 'invalid' }
  | { status: 'taken' };

export interface VerificationTokenRepository {
  /** Stores a token; with `invalidateOutstanding`, first voids the user's live tokens of that purpose. */
  create(
    token: NewVerificationToken,
    at: Date,
    invalidateOutstanding: boolean,
  ): Promise<{ id: string }>;
  /** Read-only: could this token be consumed right now? (Consume stays the authority.) */
  isUsable(tokenHash: string, purpose: TokenPurpose, at: Date): Promise<boolean>;
  /** Consumes an EMAIL_VERIFY token and marks the email verified, atomically. */
  verifyEmail(tokenHash: string, at: Date): Promise<UserRecord | null>;
  /**
   * Consumes a PASSWORD_RESET token and, in the same transaction: sets the new hash, marks the
   * email verified (the link proved the inbox), voids every other live token and revokes every
   * session. A crash can therefore never leave a changed password with live old sessions.
   */
  resetPassword(
    tokenHash: string,
    passwordHash: string,
    at: Date,
  ): Promise<PasswordResetResult | null>;
  /**
   * Consumes `userId`'s EMAIL_CHANGE token and, in one transaction, swaps to its new address
   * (marked verified) and voids every other live token. `taken` rolls back: the link stays usable.
   */
  changeEmail(tokenHash: string, userId: string, at: Date): Promise<EmailChangeResult>;
}

/** Thrown inside the transaction to roll it back when the new address is already in use. */
class EmailTakenRollback extends Error {}

type Transaction = Parameters<Parameters<Database['$transaction']>[0]>[0];

/**
 * Single use under concurrency: the conditional update is the claim; only the caller whose
 * update matched one row gets the token (updateMany returns a count, so the row is read after).
 */
async function consume(
  tx: Transaction,
  tokenHash: string,
  purpose: TokenPurpose,
  at: Date,
  userId?: string,
) {
  const { count } = await tx.verificationToken.updateMany({
    where: {
      tokenHash,
      purpose,
      usedAt: null,
      expiresAt: { gt: at },
      ...(userId ? { userId } : {}),
    },
    data: { usedAt: at },
  });
  if (count !== 1) return null;
  return tx.verificationToken.findUniqueOrThrow({ where: { tokenHash } });
}

export function createVerificationTokenRepository(prisma: Database): VerificationTokenRepository {
  return {
    create: ({ userId, purpose, tokenHash, expiresAt, newEmail }, at, invalidateOutstanding) =>
      prisma.$transaction(async (tx) => {
        if (invalidateOutstanding) {
          await tx.verificationToken.updateMany({
            where: { userId, purpose, usedAt: null },
            data: { usedAt: at },
          });
        }
        return tx.verificationToken.create({
          data: { userId, purpose, tokenHash, expiresAt, newEmail: newEmail ?? null },
          select: { id: true },
        });
      }),
    isUsable: async (tokenHash, purpose, at) =>
      (await prisma.verificationToken.count({
        where: { tokenHash, purpose, usedAt: null, expiresAt: { gt: at } },
      })) === 1,
    verifyEmail: (tokenHash, at) =>
      prisma.$transaction(async (tx) => {
        const token = await consume(tx, tokenHash, 'EMAIL_VERIFY', at);
        if (token === null) return null;
        return tx.user.update({ where: { id: token.userId }, data: { emailVerifiedAt: at } });
      }),
    resetPassword: (tokenHash, passwordHash, at) =>
      prisma.$transaction(async (tx) => {
        const token = await consume(tx, tokenHash, 'PASSWORD_RESET', at);
        if (token === null) return null;
        const { userId } = token;
        await tx.user.updateMany({
          where: { id: userId, emailVerifiedAt: null },
          data: { emailVerifiedAt: at },
        });
        const user = await tx.user.update({
          where: { id: userId },
          data: { passwordHash, passwordChangedAt: at },
        });
        await tx.verificationToken.updateMany({
          where: { userId, usedAt: null },
          data: { usedAt: at },
        });
        const revoked = await tx.session.updateManyAndReturn({
          where: { userId, revokedAt: null },
          data: { revokedAt: at },
          select: { tokenHash: true },
        });
        return { user, revokedSessionHashes: revoked.map((row) => row.tokenHash) };
      }),
    async changeEmail(tokenHash, userId, at) {
      try {
        return await withUniqueViolations(() =>
          prisma.$transaction(async (tx): Promise<EmailChangeResult> => {
            const token = await consume(tx, tokenHash, 'EMAIL_CHANGE', at, userId);
            const newEmail = token?.newEmail;
            if (!newEmail) return { status: 'invalid' };
            const clash = await tx.user.count({ where: { email: newEmail, id: { not: userId } } });
            if (clash > 0) throw new EmailTakenRollback();
            const { email: previousEmail } = await tx.user.findUniqueOrThrow({
              where: { id: userId },
            });
            const user = await tx.user.update({
              where: { id: userId },
              data: { email: newEmail, emailVerifiedAt: at },
            });
            await tx.verificationToken.updateMany({
              where: { userId, usedAt: null },
              data: { usedAt: at },
            });
            return { status: 'changed', user, previousEmail };
          }),
        );
      } catch (error) {
        if (error instanceof EmailTakenRollback || error instanceof UniqueViolationError) {
          return { status: 'taken' };
        }
        throw error;
      }
    },
  };
}
