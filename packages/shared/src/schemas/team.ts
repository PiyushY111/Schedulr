import { z } from 'zod';

import { displayNameSchema, emailSchema, timeZoneSchema } from './auth';
import { passwordSchema } from './password';

/** Phase 13 M0: how long a co-host invite link works. */
export const TEAM_INVITE_TTL_DAYS = 7;

export const USER_ROLES = ['OWNER', 'CO_HOST'] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** `POST /team/invites` (owner only). */
export const teamInviteCreateSchema = z.strictObject({
  email: emailSchema,
  name: displayNameSchema.optional(),
});
export type TeamInviteCreateInput = z.infer<typeof teamInviteCreateSchema>;

/** `POST /auth/invites/:token/accept`: the co-host's own account details. */
export const inviteAcceptSchema = z.strictObject({
  name: displayNameSchema,
  password: passwordSchema,
  timeZone: timeZoneSchema,
});
export type InviteAcceptInput = z.infer<typeof inviteAcceptSchema>;

/** `GET /auth/invites/:token`: enough for the accept page, nothing about the owner's account. */
export const invitePreviewSchema = z.strictObject({
  email: z.string(),
  name: z.string().nullable(),
  ownerName: z.string(),
  expiresAt: z.iso.datetime(),
});
export type InvitePreview = z.infer<typeof invitePreviewSchema>;

export const teamMemberSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  avatarUrl: z.string().nullable(),
  role: z.enum(USER_ROLES),
  joinedAt: z.iso.datetime(),
});
export type TeamMember = z.infer<typeof teamMemberSchema>;

export const teamInviteSchema = z.strictObject({
  id: z.uuid(),
  email: z.string(),
  name: z.string().nullable(),
  expiresAt: z.iso.datetime(),
  /** Past its expiry: resend to rotate the link. */
  expired: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type TeamInvite = z.infer<typeof teamInviteSchema>;

/** `GET /team`: the owner first, then active co-hosts; open invites (removed co-hosts are hidden). */
export const teamOverviewSchema = z.strictObject({
  members: z.array(teamMemberSchema),
  invites: z.array(teamInviteSchema),
});
export type TeamOverview = z.infer<typeof teamOverviewSchema>;
