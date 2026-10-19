import type { Database } from '../../lib/db';
import { withUniqueViolations } from '../auth/user.repository';
import type { UserRecord } from '../auth/user.repository';

export interface InviteRecord {
  id: string;
  ownerId: string;
  email: string;
  name: string | null;
  expiresAt: Date;
  createdAt: Date;
}

/** An open invite as the accept page sees it: the owner's display name, never their email. */
export interface InvitePreviewRecord extends InviteRecord {
  ownerName: string;
}

export interface MemberRecord {
  id: string;
  name: string;
  email: string;
  avatarPublicId: string | null;
  avatarVersion: number | null;
  role: 'OWNER' | 'CO_HOST';
  createdAt: Date;
}

export interface NewInvite {
  ownerId: string;
  email: string;
  name: string | null;
  tokenHash: string;
  expiresAt: Date;
}

/** The co-host's own details; the invite decides email and owner. */
export interface CoHostAccount {
  name: string;
  username: string;
  timeZone: string;
  passwordHash: string | null;
  googleSub?: string;
}

export interface AcceptInviteInput {
  tokenHash: string;
  at: Date;
  account: CoHostAccount;
  /** Google: the identity's email, which must equal the invite's (checked inside the claim). */
  expectEmail?: string;
}

/** The invite is unknown, used, revoked, expired, or its owner is gone (never says which). */
export class InviteUnavailableError extends Error {
  override readonly name = 'InviteUnavailableError';
}

/** The Google account's email is not the invited address. */
export class InviteEmailMismatchError extends Error {
  override readonly name = 'InviteEmailMismatchError';
}

/** An active account already uses the invited email. */
export class InviteEmailTakenError extends Error {
  override readonly name = 'InviteEmailTakenError';
}

export interface TeamRepository {
  /** The owner's open (unused, unrevoked) invite to `email`, expired or not. */
  findOpenInvite(ownerId: string, email: string): Promise<InviteRecord | null>;
  /** @throws UniqueViolationError when an open invite for (owner, email) appeared meanwhile. */
  createInvite(invite: NewInvite): Promise<InviteRecord>;
  /** Replaces the token and expiry of an open invite; null if not the owner's or not open. */
  rotateInvite(
    ownerId: string,
    id: string,
    token: { tokenHash: string; expiresAt: Date },
  ): Promise<InviteRecord | null>;
  /** False if the invite is not the owner's or not open. */
  revokeInvite(ownerId: string, id: string, at: Date): Promise<boolean>;
  listOpenInvites(ownerId: string): Promise<InviteRecord[]>;
  /** The owner, then active co-hosts by join date (removed co-hosts never appear). */
  listMembers(ownerId: string): Promise<MemberRecord[]>;
  countActiveCoHosts(ownerId: string): Promise<number>;
  findInvitePreview(tokenHash: string, at: Date): Promise<InvitePreviewRecord | null>;
  /**
   * One transaction: claim the invite (single use), then create the co-host, or reactivate a
   * removed co-host with the same email. Rolls back on any refusal.
   * @throws InviteUnavailableError | InviteEmailMismatchError | InviteEmailTakenError
   * @throws UniqueViolationError (username clash; the caller retries with another username)
   */
  acceptInvite(input: AcceptInviteInput): Promise<UserRecord>;
  /**
   * Soft removal: marks the co-host deactivated, voids their emailed tokens and deactivates
   * their host assignments (they leave every event's host list). Null when
   * `userId` is not an active co-host of `ownerId`.
   */
  deactivateCoHost(ownerId: string, userId: string, at: Date): Promise<{ id: string } | null>;
}

const inviteSelect = {
  id: true,
  ownerId: true,
  email: true,
  name: true,
  expiresAt: true,
  createdAt: true,
} as const;

const memberSelect = {
  id: true,
  name: true,
  email: true,
  avatarPublicId: true,
  avatarVersion: true,
  role: true,
  createdAt: true,
} as const;

const open = { usedAt: null, revokedAt: null };
/** Only an active OWNER can have a team: a co-host can never invite through a stale row. */
const activeOwner = { role: 'OWNER', deactivatedAt: null } as const;

export function createTeamRepository(prisma: Database): TeamRepository {
  return {
    findOpenInvite: (ownerId, email) =>
      prisma.teamInvite.findFirst({ where: { ownerId, email, ...open }, select: inviteSelect }),

    createInvite: (invite) =>
      withUniqueViolations(() => prisma.teamInvite.create({ data: invite, select: inviteSelect })),

    async rotateInvite(ownerId, id, { tokenHash, expiresAt }) {
      const [row] = await prisma.teamInvite.updateManyAndReturn({
        where: { id, ownerId, ...open },
        data: { tokenHash, expiresAt },
        select: inviteSelect,
      });
      return row ?? null;
    },

    async revokeInvite(ownerId, id, at) {
      const { count } = await prisma.teamInvite.updateMany({
        where: { id, ownerId, ...open },
        data: { revokedAt: at },
      });
      return count > 0;
    },

    listOpenInvites: (ownerId) =>
      prisma.teamInvite.findMany({
        where: { ownerId, ...open },
        select: inviteSelect,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),

    async listMembers(ownerId) {
      const [owner, coHosts] = await Promise.all([
        prisma.user.findFirst({ where: { id: ownerId, ...activeOwner }, select: memberSelect }),
        prisma.user.findMany({
          where: { teamOwnerId: ownerId, role: 'CO_HOST', deactivatedAt: null },
          select: memberSelect,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
      ]);
      return owner === null ? coHosts : [owner, ...coHosts];
    },

    countActiveCoHosts: (ownerId) =>
      prisma.user.count({ where: { teamOwnerId: ownerId, role: 'CO_HOST', deactivatedAt: null } }),

    async findInvitePreview(tokenHash, at) {
      const row = await prisma.teamInvite.findFirst({
        where: { tokenHash, ...open, expiresAt: { gt: at }, owner: activeOwner },
        select: { ...inviteSelect, owner: { select: { name: true } } },
      });
      if (row === null) return null;
      const { owner, ...invite } = row;
      return { ...invite, ownerName: owner.name };
    },

    acceptInvite: ({ tokenHash, at, account, expectEmail }) =>
      withUniqueViolations(() =>
        prisma.$transaction(async (tx) => {
          // The claim is the lock: a second accept of the same token finds nothing to update.
          const [invite] = await tx.teamInvite.updateManyAndReturn({
            where: { tokenHash, ...open, expiresAt: { gt: at }, owner: activeOwner },
            data: { usedAt: at },
            select: { ownerId: true, email: true },
          });
          if (invite === undefined) throw new InviteUnavailableError();
          if (
            expectEmail !== undefined &&
            expectEmail.toLowerCase() !== invite.email.toLowerCase()
          ) {
            throw new InviteEmailMismatchError();
          }
          const fields = {
            ...account,
            role: 'CO_HOST' as const,
            teamOwnerId: invite.ownerId,
            deactivatedAt: null,
            // The emailed link proved the address.
            emailVerifiedAt: at,
          };
          const existing = await tx.user.findUnique({
            where: { email: invite.email },
            select: { id: true, role: true, deactivatedAt: true },
          });
          if (existing === null) {
            return tx.user.create({ data: { ...fields, email: invite.email } });
          }
          if (existing.role !== 'CO_HOST' || existing.deactivatedAt === null) {
            throw new InviteEmailTakenError();
          }
          // A removed co-host comes back: same row, so their booking history stays attached.
          return tx.user.update({ where: { id: existing.id }, data: fields });
        }),
      ),

    deactivateCoHost: (ownerId, userId, at) =>
      prisma.$transaction(async (tx) => {
        const [row] = await tx.user.updateManyAndReturn({
          where: { id: userId, teamOwnerId: ownerId, role: 'CO_HOST', deactivatedAt: null },
          data: { deactivatedAt: at },
          select: { id: true },
        });
        if (row === undefined) return null;
        await tx.verificationToken.updateMany({
          where: { userId, usedAt: null },
          data: { usedAt: at },
        });
        // Phase 13 M2: out of every event they host (kept, inactive, for history).
        await tx.hostAssignment.updateMany({ where: { userId }, data: { active: false } });
        return row;
      }),
  };
}
