import { ErrorCode } from '@scheduler/shared';
import type { DeleteAccountInput } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { AppError, UnauthorizedError, ValidationError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import type { UserRepository } from '../auth/user.repository';
import type { AvatarService } from '../avatar/avatar.service';
import type { OAuthService } from '../integrations/oauth.service';
import type { IntegrationsRepository } from '../integrations/repository';
import type { AuthContext } from '../sessions/auth-context';
import type { SessionService } from '../sessions/session.service';
import type { TeamRepository } from '../team/team.repository';

import type { AccountDeletionRepository } from './account-deletion.repository';

export interface AccountDeletionDeps {
  repository: AccountDeletionRepository;
  users: UserRepository;
  sessions: SessionService;
  integrations: Pick<IntegrationsRepository, 'listConnections'>;
  calendarOAuth: Pick<OAuthService, 'disconnect'>;
  avatars: Pick<AvatarService, 'discard'>;
  /** Phase 13: an owner's co-hosts are other people's accounts; they are never deleted here. */
  team: Pick<TeamRepository, 'countActiveCoHosts'>;
  clock: Clock;
  logger: Logger;
}

/**
 * Multi-user (2026-10-16): an account holder deletes their account. Upcoming bookings must be
 * cancelled first, so every invitee is told through the normal cancellation flow; past bookings
 * go with the account.
 */
export function createAccountDeletionService({
  repository,
  users,
  sessions,
  integrations,
  calendarOAuth,
  avatars,
  team,
  clock,
  logger,
}: AccountDeletionDeps) {
  /** Revokes each Google grant (best effort inside `disconnect`) before the rows disappear. */
  async function disconnectCalendars(userId: string): Promise<void> {
    for (const connection of await integrations.listConnections(userId)) {
      await calendarOAuth.disconnect(userId, connection.id);
    }
  }

  return {
    async deleteAccount(auth: AuthContext, { username }: DeleteAccountInput): Promise<void> {
      const user = await users.findById(auth.userId);
      if (user === null) throw new UnauthorizedError();
      if (username.toLowerCase() !== user.username.toLowerCase()) {
        throw new ValidationError('Type your username to confirm');
      }
      const upcoming = await repository.countUpcomingBookings(user.id, clock.now());
      if (upcoming > 0) {
        throw new AppError(
          ErrorCode.ACCOUNT_HAS_UPCOMING_BOOKINGS,
          409,
          'Cancel your upcoming bookings before deleting your account',
          { details: { upcoming } },
        );
      }

      const coHosts = await team.countActiveCoHosts(user.id);
      if (coHosts > 0) {
        throw new AppError(
          ErrorCode.ACCOUNT_HAS_TEAM_MEMBERS,
          409,
          'Remove your co-hosts before deleting your account',
          { details: { coHosts } },
        );
      }

      await disconnectCalendars(user.id);
      await avatars.discard(user.id);
      // Clears the session cache too: other browsers are signed out on their next request.
      await sessions.revokeAllForUser(user.id);
      await repository.deleteAccount(user.id);
      logger.info({ event: 'account.deleted', userId: user.id }, 'Account deleted');
    },
  };
}

export type AccountDeletionService = ReturnType<typeof createAccountDeletionService>;
