import type { InvitePreview, TeamInvite, TeamMember } from '@scheduler/shared';

import type { AvatarUrlFn } from '../auth/auth.mapper';

import type { InvitePreviewRecord, InviteRecord, MemberRecord } from './team.repository';

export function toTeamMember(member: MemberRecord, avatarUrl: AvatarUrlFn): TeamMember {
  return {
    id: member.id,
    name: member.name,
    email: member.email,
    avatarUrl:
      member.avatarPublicId === null || member.avatarVersion === null
        ? null
        : avatarUrl(member.avatarPublicId, member.avatarVersion),
    role: member.role,
    joinedAt: member.createdAt.toISOString(),
  };
}

export function toTeamInvite(invite: InviteRecord, now: number): TeamInvite {
  return {
    id: invite.id,
    email: invite.email,
    name: invite.name,
    expiresAt: invite.expiresAt.toISOString(),
    expired: invite.expiresAt.getTime() <= now,
    createdAt: invite.createdAt.toISOString(),
  };
}

/** Picks fields explicitly: the anonymous accept page never sees ids or the owner's email. */
export function toInvitePreview(invite: InvitePreviewRecord): InvitePreview {
  return {
    email: invite.email,
    name: invite.name,
    ownerName: invite.ownerName,
    expiresAt: invite.expiresAt.toISOString(),
  };
}
