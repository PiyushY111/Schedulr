import type { PublicProfile } from '@scheduler/shared';

import type { UserRecord } from '../auth/user.repository';

/**
 * The ONLY way user data reaches public routes. Picks fields explicitly (never spreads the row),
 * so a new column can never leak by accident: no email, id, googleSub or password hash.
 */
export function toPublicProfile(user: UserRecord): PublicProfile {
  return {
    username: user.username,
    name: user.name,
    bio: user.bio,
    // Derived from avatarPublicId/avatarVersion by the Cloudinary URL builder in M9.
    avatarUrl: null,
    timeZone: user.timeZone,
  };
}
