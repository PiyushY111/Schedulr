import type { PreferencesUpdate, ProfileUpdate } from '@scheduler/shared';

import type { Database } from '../../lib/db';
import { withUniqueViolations } from '../auth/user.repository';
import type { UserRecord } from '../auth/user.repository';

export interface ProfileRepository {
  /** @throws UniqueViolationError (username taken; the unique index decides races) */
  updateProfile(userId: string, patch: ProfileUpdate): Promise<UserRecord>;
  updatePreferences(userId: string, patch: PreferencesUpdate): Promise<UserRecord>;
  setAvatar(userId: string, publicId: string | null, version: number | null): Promise<UserRecord>;
  /** Case-insensitive (citext). */
  findByUsername(username: string): Promise<UserRecord | null>;
  /** Multi-user: only verified accounts have a public page (anonymous routes use this). */
  findPublishedByUsername(username: string): Promise<UserRecord | null>;
}

/** Only the fields the client sent (Prisma's types reject explicit `undefined`). */
const defined = <T extends object>(patch: T) =>
  Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]-?: Exclude<T[K], undefined>;
  };

export function createProfileRepository(prisma: Database): ProfileRepository {
  return {
    updateProfile: (userId, patch) =>
      withUniqueViolations(() =>
        prisma.user.update({ where: { id: userId }, data: defined(patch) }),
      ),
    updatePreferences: (userId, patch) =>
      prisma.user.update({ where: { id: userId }, data: defined(patch) }),
    setAvatar: (userId, avatarPublicId, avatarVersion) =>
      prisma.user.update({ where: { id: userId }, data: { avatarPublicId, avatarVersion } }),
    findByUsername: (username) => prisma.user.findUnique({ where: { username } }),
    // Phase 13 (D1): only owners have a public page; co-hosts appear as hosts, never by username.
    findPublishedByUsername: (username) =>
      prisma.user.findFirst({
        where: { username, emailVerifiedAt: { not: null }, role: 'OWNER', deactivatedAt: null },
      }),
  };
}
