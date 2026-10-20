import type { Me, PublicProfile } from '@scheduler/shared';

import { isAdminAccount } from '../../lib/admin';

import type { UserRecord } from './user.repository';

/** URL of a stored avatar (buildAvatarUrl); null when it cannot be served. */
export type AvatarUrlFn = (publicId: string, version: number) => string | null;

const avatarOf = (user: UserRecord, avatarUrl: AvatarUrlFn) =>
  user.avatarPublicId === null || user.avatarVersion === null
    ? null
    : avatarUrl(user.avatarPublicId, user.avatarVersion);

/** The API's view of the signed-in user. Never includes the password hash or Google subject. */
export function toMe(
  user: UserRecord,
  avatarUrl: AvatarUrlFn,
  adminEmails: readonly string[] = [],
): Me {
  const emailVerified = user.emailVerifiedAt !== null;
  return {
    id: user.id,
    email: user.email,
    emailVerified,
    name: user.name,
    username: user.username,
    bio: user.bio,
    avatarUrl: avatarOf(user, avatarUrl),
    timeZone: user.timeZone,
    locale: user.locale,
    weekStart: user.weekStart,
    timeFormat: user.timeFormat,
    hasPassword: user.passwordHash !== null,
    googleLinked: user.googleSub !== null,
    twoFactorEnabled: user.totpEnabledAt !== null,
    createdAt: user.createdAt.toISOString(),
    isAdmin: isAdminAccount(
      { isAdmin: user.isAdmin, email: user.email, emailVerified },
      adminEmails,
    ),
    role: user.role,
  };
}

/**
 * The ONLY way user data reaches public routes. Picks fields explicitly (never spreads the row),
 * so a new column can never leak by accident: no email, id, googleSub or password hash.
 */
export function toPublicProfile(user: UserRecord, avatarUrl: AvatarUrlFn): PublicProfile {
  return {
    username: user.username,
    name: user.name,
    bio: user.bio,
    avatarUrl: avatarOf(user, avatarUrl),
    timeZone: user.timeZone,
  };
}

/** Mappers bound to the configured media, injected wherever users are rendered. */
export interface UserViews {
  me(user: UserRecord): Me;
  publicProfile(user: UserRecord): PublicProfile;
}

export const createUserViews = (
  avatarUrl: AvatarUrlFn,
  adminEmails: readonly string[] = [],
): UserViews => ({
  me: (user) => toMe(user, avatarUrl, adminEmails),
  publicProfile: (user) => toPublicProfile(user, avatarUrl),
});
