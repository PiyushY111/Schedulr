import type { PublicProfile } from '@scheduler/shared';
import { normaliseUsername, usernameIssue } from '@scheduler/shared';

import { NotFoundError } from '../../lib/errors';
import type { ProfileRepository } from '../profile/profile.repository';

import { toPublicProfile } from './public-profile.mapper';

export function createPublicProfileService(profiles: Pick<ProfileRepository, 'findByUsername'>) {
  return {
    /** Reserved or malformed names are 404 without touching the database. */
    async byUsername(raw: string): Promise<PublicProfile> {
      if (usernameIssue(raw) !== undefined) throw new NotFoundError('Profile not found');
      const user = await profiles.findByUsername(normaliseUsername(raw));
      if (user === null) throw new NotFoundError('Profile not found');
      return toPublicProfile(user);
    },
  };
}

export type PublicProfileService = ReturnType<typeof createPublicProfileService>;
