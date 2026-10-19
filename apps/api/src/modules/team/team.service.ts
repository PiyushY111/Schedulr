import { toDbInstant } from '@scheduler/scheduling';
import { ErrorCode } from '@scheduler/shared';
import type { TeamInvite, TeamInviteCreateInput, TeamOverview } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { AppError, NotFoundError, UnauthorizedError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import type { AvatarUrlFn } from '../auth/auth.mapper';
import { UniqueViolationError } from '../auth/user.repository';
import type { UserRepository } from '../auth/user.repository';
import type { AuthContext } from '../sessions/auth-context';
import type { SessionService } from '../sessions/session.service';

import { issueInviteToken } from './invite-tokens';
import type { IssuedInviteToken } from './invite-tokens';
import { toTeamInvite, toTeamMember } from './team.mapper';
import type { InviteRecord, TeamRepository } from './team.repository';

export interface CoHostInviteEmail {
  invite: InviteRecord;
  token: IssuedInviteToken;
  inviterName: string;
}

export interface TeamServiceDeps {
  repository: TeamRepository;
  users: Pick<UserRepository, 'findById' | 'findByEmail'>;
  sessions: Pick<SessionService, 'revokeAllForUser'>;
  /** Queues the `co-host-invite` email (lib/auth-mail.ts). */
  sendInvite: (email: CoHostInviteEmail) => Promise<void>;
  /** Revokes a removed co-host's Google grants and stops syncing their calendars. */
  disconnectCalendars: (userId: string) => Promise<void>;
  avatarUrl: AvatarUrlFn;
  clock: Clock;
  logger: Logger;
}

const invitePending = () =>
  new AppError(
    ErrorCode.INVITE_PENDING,
    409,
    'This person already has an open invite. Resend it instead.',
  );

const emailTaken = () =>
  new AppError(ErrorCode.EMAIL_TAKEN, 409, 'An account with this email already exists');

const inviteNotFound = () => new NotFoundError('Invite not found');

/** Phase 13 M0: the owner's side of co-hosts — invite, resend, revoke, list, remove. */
export function createTeamService({
  repository,
  users,
  sessions,
  sendInvite,
  disconnectCalendars,
  avatarUrl,
  clock,
  logger,
}: TeamServiceDeps) {
  async function ownerOf(auth: AuthContext) {
    const owner = await users.findById(auth.userId);
    if (owner === null) throw new UnauthorizedError();
    return owner;
  }

  /** A removed co-host may be invited back; any other account with the email may not. */
  async function assertInvitable(email: string) {
    const existing = await users.findByEmail(email);
    if (existing === null) return;
    if (existing.role === 'CO_HOST' && existing.deactivatedAt !== null) return;
    throw emailTaken();
  }

  /** An open invite blocks a new one until it expires; an expired one is replaced. */
  async function clearExpired(ownerId: string, email: string, now: number) {
    const current = await repository.findOpenInvite(ownerId, email);
    if (current === null) return;
    if (current.expiresAt.getTime() > now) throw invitePending();
    await repository.revokeInvite(ownerId, current.id, toDbInstant(now));
  }

  return {
    async overview(auth: AuthContext): Promise<TeamOverview> {
      const now = clock.now();
      const [members, invites] = await Promise.all([
        repository.listMembers(auth.userId),
        repository.listOpenInvites(auth.userId),
      ]);
      return {
        members: members.map((member) => toTeamMember(member, avatarUrl)),
        invites: invites.map((invite) => toTeamInvite(invite, now)),
      };
    },

    async invite(auth: AuthContext, { email, name }: TeamInviteCreateInput): Promise<TeamInvite> {
      const owner = await ownerOf(auth);
      const now = clock.now();
      await assertInvitable(email);
      await clearExpired(owner.id, email, now);
      const token = issueInviteToken(now);
      let invite: InviteRecord;
      try {
        invite = await repository.createInvite({
          ownerId: owner.id,
          email,
          name: name ?? null,
          tokenHash: token.tokenHash,
          expiresAt: token.expiresAt,
        });
      } catch (error) {
        // Two invites raced; the partial unique index kept one.
        if (error instanceof UniqueViolationError) throw invitePending();
        throw error;
      }
      await sendInvite({ invite, token, inviterName: owner.name });
      logger.info(
        { event: 'team.invite_sent', userId: owner.id, inviteId: invite.id },
        'Invite sent',
      );
      return toTeamInvite(invite, now);
    },

    /** Rotates the link (the old one stops working) and restarts the 7 days. */
    async resend(auth: AuthContext, inviteId: string): Promise<TeamInvite> {
      const owner = await ownerOf(auth);
      const now = clock.now();
      const token = issueInviteToken(now);
      const invite = await repository.rotateInvite(owner.id, inviteId, token);
      if (invite === null) throw inviteNotFound();
      await assertInvitable(invite.email);
      await sendInvite({ invite, token, inviterName: owner.name });
      logger.info({ event: 'team.invite_resent', userId: owner.id, inviteId }, 'Invite resent');
      return toTeamInvite(invite, now);
    },

    async revoke(auth: AuthContext, inviteId: string): Promise<void> {
      const revoked = await repository.revokeInvite(
        auth.userId,
        inviteId,
        toDbInstant(clock.now()),
      );
      if (!revoked) throw inviteNotFound();
      logger.info(
        { event: 'team.invite_revoked', userId: auth.userId, inviteId },
        'Invite revoked',
      );
    },

    /**
     * Soft removal: the account stays (past bookings keep their host) but can no longer sign
     * in; every session dies now and their calendars are disconnected.
     */
    async removeMember(auth: AuthContext, userId: string): Promise<void> {
      const removed = await repository.deactivateCoHost(
        auth.userId,
        userId,
        toDbInstant(clock.now()),
      );
      if (removed === null) throw new NotFoundError('Team member not found');
      await sessions.revokeAllForUser(userId);
      await disconnectCalendars(userId);
      logger.info(
        { event: 'team.member_removed', userId: auth.userId, coHostId: userId },
        'Co-host removed',
      );
    },
  };
}

export type TeamService = ReturnType<typeof createTeamService>;
