import type { PreferencesUpdate, ProfileUpdate, UsernameIssue } from '@scheduler/shared';
import { ErrorCode, normaliseUsername, usernameIssue } from '@scheduler/shared';

import { AppError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { UniqueViolationError } from '../auth/user.repository';
import type { UserRecord } from '../auth/user.repository';
import { noInvalidation } from '../availability/invalidation';
import type { AvailabilityInvalidator } from '../availability/invalidation';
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
  onAvailabilityChange = noInvalidation,
  onTimeZoneChange = () => Promise.resolve(),
}: {
  profiles: ProfileRepository;
  logger: Logger;
  /** Runs after a preferences save: the week start decides weekly limits. */
  onAvailabilityChange?: AvailabilityInvalidator;
  /** Phase 10 M5: the digests keep their local times in the new zone (never throws). */
  onTimeZoneChange?: (userId: string) => Promise<void>;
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

    async updatePreferences(auth: AuthContext, patch: PreferencesUpdate): Promise<UserRecord> {
      const user = await profiles.updatePreferences(auth.userId, patch);
      await onAvailabilityChange(auth.userId);
      if (patch.timeZone !== undefined) await onTimeZoneChange(auth.userId);
      return user;
    },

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
