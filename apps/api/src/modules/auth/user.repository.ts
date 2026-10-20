import { Prisma } from '@scheduler/db';

import type { Database } from '../../lib/db';
import type { AuthRole } from '../sessions/auth-context';

/** The user row as the auth module sees it; mappers decide what leaves the API. */
export interface UserRecord {
  id: string;
  email: string;
  emailVerifiedAt: Date | null;
  passwordHash: string | null;
  passwordChangedAt: Date | null;
  googleSub: string | null;
  username: string;
  name: string;
  bio: string | null;
  avatarPublicId: string | null;
  avatarVersion: number | null;
  timeZone: string;
  locale: string;
  weekStart: 'MONDAY' | 'SUNDAY';
  timeFormat: 'H12' | 'H24';
  role: AuthRole;
  /** Multi-user: the stored operator flag (see lib/admin.ts). */
  isAdmin: boolean;
  /** Phase 13: the owner a co-host works for (null for owners). */
  teamOwnerId: string | null;
  /** Phase 13: a removed co-host; such an account can never sign in. */
  deactivatedAt: Date | null;
  /** F01: two-factor sign-in is on since then (the secret itself stays in the 2FA module). */
  totpEnabledAt: Date | null;
  createdAt: Date;
}

export interface NewOwner {
  email: string;
  /** Null for an owner created by Google sign-in. */
  passwordHash: string | null;
  name: string;
  username: string;
  timeZone: string;
  googleSub?: string;
  emailVerifiedAt?: Date;
}

/** Which unique rule an insert broke: the single-owner index, the email or the username. */
export type UniqueTarget = 'email' | 'username' | 'google' | 'unknown';

export class UniqueViolationError extends Error {
  override readonly name = 'UniqueViolationError';

  constructor(
    readonly target: UniqueTarget,
    options?: ErrorOptions,
  ) {
    super(`Unique constraint violated: ${target}`, options);
  }
}

const INDEX_TARGETS: Readonly<Record<string, UniqueTarget>> = {
  users_email_key: 'email',
  users_username_key: 'username',
  users_google_sub_key: 'google',
};

function uniqueTarget(error: Prisma.PrismaClientKnownRequestError): UniqueTarget {
  const meta = error.meta as
    { driverAdapterError?: { cause?: { constraint?: { index?: string } } } } | undefined;
  const index = meta?.driverAdapterError?.cause?.constraint?.index;
  return (index === undefined ? undefined : INDEX_TARGETS[index]) ?? 'unknown';
}

export interface UserRepository {
  findByEmail(email: string): Promise<UserRecord | null>;
  findById(id: string): Promise<UserRecord | null>;
  findByGoogleSub(googleSub: string): Promise<UserRecord | null>;
  /** Links (or with null, unlinks) a Google account. @throws UniqueViolationError */
  setGoogleSub(id: string, googleSub: string | null): Promise<UserRecord>;
  ownerExists(): Promise<boolean>;
  /** @throws UniqueViolationError */
  createOwner(owner: NewOwner): Promise<UserRecord>;
  /** Replaces the hash only if it is still `expected` (a reset/change in between wins). */
  updatePasswordHash(id: string, passwordHash: string, expected: string): Promise<void>;
  /** A real password change: new hash + passwordChangedAt, and every live emailed token voided. */
  setPassword(id: string, passwordHash: string, at: Date): Promise<UserRecord>;
}

export async function withUniqueViolations<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new UniqueViolationError(uniqueTarget(error), { cause: error });
    }
    throw error;
  }
}

export function createUserRepository(prisma: Database): UserRepository {
  return {
    findByEmail: (email) => prisma.user.findUnique({ where: { email } }),
    findById: (id) => prisma.user.findUnique({ where: { id } }),
    findByGoogleSub: (googleSub) => prisma.user.findUnique({ where: { googleSub } }),
    setGoogleSub: (id, googleSub) =>
      withUniqueViolations(() => prisma.user.update({ where: { id }, data: { googleSub } })),
    ownerExists: async () => (await prisma.user.count({ where: { role: 'OWNER' } })) > 0,
    createOwner: (owner) =>
      withUniqueViolations(() => prisma.user.create({ data: { ...owner, role: 'OWNER' } })),
    setPassword: (id, passwordHash, at) =>
      prisma.$transaction(async (tx) => {
        await tx.verificationToken.updateMany({
          where: { userId: id, usedAt: null },
          data: { usedAt: at },
        });
        return tx.user.update({ where: { id }, data: { passwordHash, passwordChangedAt: at } });
      }),
    async updatePasswordHash(id, passwordHash, expected) {
      // Rehash on login keeps the same password, so passwordChangedAt stays untouched.
      await prisma.user.updateMany({
        where: { id, passwordHash: expected },
        data: { passwordHash },
      });
    },
  };
}
