import type { PublicProfile } from '@scheduler/shared';
import { normaliseUsername, usernameIssue } from '@scheduler/shared';

import { NotFoundError } from '../../lib/errors';
import type { UserViews } from '../auth/auth.mapper';
import type { ProfileRepository } from '../profile/profile.repository';

export function createPublicProfileService(
  profiles: Pick<ProfileRepository, 'findPublishedByUsername'>,
  views: UserViews,
) {
  return {
    /** Reserved or malformed names are 404 without touching the database. */
    async byUsername(raw: string): Promise<PublicProfile> {
      if (usernameIssue(raw) !== undefined) throw new NotFoundError('Profile not found');
      const user = await profiles.findPublishedByUsername(normaliseUsername(raw));
      if (user === null) throw new NotFoundError('Profile not found');
      return views.publicProfile(user);
    },
  };
}

export type PublicProfileService = ReturnType<typeof createPublicProfileService>;
