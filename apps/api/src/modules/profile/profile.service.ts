import type { PreferencesUpdate, ProfileUpdate, UsernameIssue } from '@scheduler/shared';
import { ErrorCode, normaliseUsername, usernameIssue } from '@scheduler/shared';

import { AppError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { UniqueViolationError } from '../auth/user.repository';
import type { UserRecord } from '../auth/user.repository';
import type { AuthContext } from '../sessions/auth-context';

import type { ProfileRepository } from './profile.repository';

export type UsernameAvailability =
  { available: true } | { available: false; reason: UsernameIssue | 'taken' };

const usernameTaken = () =>
  new AppError(ErrorCode.USERNAME_TAKEN, 409, 'This username is taken', {
    details: { reason: 'taken' },
  });

export function createProfileService({
  profiles,
  logger,
}: {
  profiles: ProfileRepository;
  logger: Logger;
}) {
  return {
    async updateProfile(auth: AuthContext, patch: ProfileUpdate): Promise<UserRecord> {
      try {
        const user = await profiles.updateProfile(auth.userId, patch);
        logger.info(
          { event: 'profile.updated', userId: user.id, fields: Object.keys(patch) },
          'Profile updated',
        );
        return user;
      } catch (error) {
        // The unique index decides a race between the availability check and this save.
        if (error instanceof UniqueViolationError && error.target === 'username')
          throw usernameTaken();
        throw error;
      }
    },

    updatePreferences: (auth: AuthContext, patch: PreferencesUpdate): Promise<UserRecord> =>
      profiles.updatePreferences(auth.userId, patch),

    /** The owner's own username counts as available (renaming to itself is a no-op). */
    async usernameAvailability(auth: AuthContext, raw: string): Promise<UsernameAvailability> {
      const issue = usernameIssue(raw);
      if (issue !== undefined) return { available: false, reason: issue };
      const holder = await profiles.findByUsername(normaliseUsername(raw));
      if (holder === null || holder.id === auth.userId) return { available: true };
      return { available: false, reason: 'taken' };
    },
  };
}

export type ProfileService = ReturnType<typeof createProfileService>;
