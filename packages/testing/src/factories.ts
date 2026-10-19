import { randomBytes } from 'node:crypto';

import argon2 from 'argon2';

import type { Prisma, PrismaClient, User } from '@scheduler/db';

/**
 * Cheap argon2id parameters so tests stay fast. Production parameters come from
 * `ARGON2_MEMORY_KIB` (apps/api); hashes made here still verify there because argon2
 * encodes its parameters in the hash string.
 */
export const TEST_ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 1_024,
  timeCost: 1,
  parallelism: 1,
} as const;

export const DEFAULT_TEST_PASSWORD = 'test-password-1234';

export type UserFixture = Omit<Prisma.UserCreateInput, 'passwordHash'> & {
  /** Plain-text password; `null` makes a Google-only account. */
  password: string | null;
};

export interface BuiltUser extends UserFixture {
  email: string;
  username: string;
  name: string;
  password: string;
}

const SUFFIX_BYTES = 4;

/** Valid owner data (not persisted); email and username are unique per call, across workers. */
export function buildUser(overrides: Partial<BuiltUser> = {}): BuiltUser {
  const suffix = randomBytes(SUFFIX_BYTES).toString('hex');
  return {
    email: `owner-${suffix}@example.test`,
    username: `owner-${suffix}`,
    name: `Owner ${suffix}`,
    password: DEFAULT_TEST_PASSWORD,
    ...overrides,
  };
}

export interface CreatedOwner<Password extends string | null = string> {
  user: User;
  /** The plain-text password (null for a Google-only owner), for login tests. */
  password: Password;
}

type OwnerOverrides = Partial<Omit<UserFixture, 'password'>>;

/** Inserts the owner, hashing the password with {@link TEST_ARGON2_OPTIONS}. */
export async function createOwner(
  prisma: PrismaClient,
  overrides?: OwnerOverrides & { password?: string },
): Promise<CreatedOwner>;
/** A Google-only owner: no password hash. */
export async function createOwner(
  prisma: PrismaClient,
  overrides: OwnerOverrides & { password: null },
): Promise<CreatedOwner<null>>;
export async function createOwner(
  prisma: PrismaClient,
  overrides: Partial<UserFixture> = {},
): Promise<CreatedOwner<string | null>> {
  // Verified by default (multi-user: only verified accounts have a public page); pass
  // `emailVerifiedAt: null` for an account that has not confirmed its email yet.
  const { password, ...data } = { ...buildUser(), emailVerifiedAt: new Date(), ...overrides };
  const passwordHash = password === null ? null : await argon2.hash(password, TEST_ARGON2_OPTIONS);
  const user = await prisma.user.create({ data: { ...data, passwordHash, role: 'OWNER' } });
  return { user, password };
}

/** Phase 13: a co-host of `teamOwnerId` (verified, with a password unless `password: null`). */
export async function createCoHost(
  prisma: PrismaClient,
  teamOwnerId: string,
  overrides: OwnerOverrides & { password?: string } = {},
): Promise<CreatedOwner> {
  const suffix = randomBytes(SUFFIX_BYTES).toString('hex');
  const { password, ...data } = {
    ...buildUser({
      email: `cohost-${suffix}@example.test`,
      username: `cohost-${suffix}`,
      name: `Co-host ${suffix}`,
    }),
    emailVerifiedAt: new Date(),
    ...overrides,
  };
  const passwordHash = await argon2.hash(password, TEST_ARGON2_OPTIONS);
  const user = await prisma.user.create({
    data: { ...data, passwordHash, role: 'CO_HOST', teamOwner: { connect: { id: teamOwnerId } } },
  });
  return { user, password };
}
