import { toDbInstant } from '@scheduler/scheduling';
import { TEAM_INVITE_TTL_DAYS } from '@scheduler/shared';

import { generateToken, hashToken } from '../../lib/tokens';

const DAY_MS = 86_400_000;
export const TEAM_INVITE_TTL_MS = TEAM_INVITE_TTL_DAYS * DAY_MS;
/** `generateToken()` output: anything else is refused before touching the database. */
const INVITE_TOKEN_FORMAT = /^[\w-]{43}$/;

export interface IssuedInviteToken {
  /** Goes into the emailed link only; never stored or logged. */
  token: string;
  tokenHash: string;
  expiresAt: Date;
}

/** A fresh invite link secret, valid for {@link TEAM_INVITE_TTL_DAYS} days from `now`. */
export function issueInviteToken(now: number): IssuedInviteToken {
  const token = generateToken();
  return { token, tokenHash: hashToken(token), expiresAt: toDbInstant(now + TEAM_INVITE_TTL_MS) };
}

/** The stored hash for a token from a link, or undefined when it cannot be one of ours. */
export function inviteTokenHash(token: string): string | undefined {
  return INVITE_TOKEN_FORMAT.test(token) ? hashToken(token) : undefined;
}
