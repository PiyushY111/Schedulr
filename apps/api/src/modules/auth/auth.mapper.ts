import type { Me } from '@scheduler/shared';

import type { UserRecord } from './user.repository';

/** The API's view of the signed-in user. Never includes the password hash or Google subject. */
export function toMe(user: UserRecord): Me {
  return {
    id: user.id,
    email: user.email,
    emailVerified: user.emailVerifiedAt !== null,
    name: user.name,
    username: user.username,
    bio: user.bio,
    // Derived from avatarPublicId/avatarVersion by the Cloudinary URL builder in M9.
    avatarUrl: null,
    timeZone: user.timeZone,
    locale: user.locale,
    weekStart: user.weekStart,
    timeFormat: user.timeFormat,
    hasPassword: user.passwordHash !== null,
    googleLinked: user.googleSub !== null,
  };
}
