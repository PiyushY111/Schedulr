import { AUTH_TOKEN_TTL_MINUTES } from '@scheduler/shared';

import { generateToken, hashToken } from '../../lib/tokens';
import type { UserRecord } from '../auth/user.repository';

import type {
  EmailChangeResult,
  PasswordResetResult,
  TokenPurpose,
  VerificationTokenRepository,
} from './verification-token.repository';

/**
 * A new verify / email-change link replaces the old one. Reset links do not: otherwise anyone who
 * knows the email could keep voiding the owner's link. A successful reset voids them all.
 */
const REPLACES_OUTSTANDING: Readonly<Record<TokenPurpose, boolean>> = {
  EMAIL_VERIFY: true,
  EMAIL_CHANGE: true,
  PASSWORD_RESET: false,
};

const MINUTE_MS = 60_000;

export interface IssuedToken {
  /** Raw token for the emailed link. Returned once; only its sha256 is stored. */
  token: string;
  tokenId: string;
  expiresAt: Date;
}

/** Hashed, single-use, expiring tokens for emailed links. */
export function createVerificationService(
  repository: VerificationTokenRepository,
  now: () => Date = () => new Date(),
) {
  return {
    async issue(
      userId: string,
      purpose: TokenPurpose,
      { newEmail }: { newEmail?: string } = {},
    ): Promise<IssuedToken> {
      const at = now();
      const token = generateToken();
      const expiresAt = new Date(at.getTime() + AUTH_TOKEN_TTL_MINUTES[purpose] * MINUTE_MS);
      const { id } = await repository.create(
        { userId, purpose, tokenHash: hashToken(token), expiresAt, newEmail },
        at,
        REPLACES_OUTSTANDING[purpose],
      );
      return { token, tokenId: id, expiresAt };
    },

    /** The verified user, or null for an unknown, used, expired or wrong-purpose token. */
    verifyEmail: (token: string): Promise<UserRecord | null> =>
      repository.verifyEmail(hashToken(token), now()),

    isUsable: (token: string, purpose: TokenPurpose): Promise<boolean> =>
      repository.isUsable(hashToken(token), purpose, now()),

    resetPassword: (token: string, passwordHash: string): Promise<PasswordResetResult | null> =>
      repository.resetPassword(hashToken(token), passwordHash, now()),

    changeEmail: (token: string, userId: string): Promise<EmailChangeResult> =>
      repository.changeEmail(hashToken(token), userId, now()),
  };
}

export type VerificationService = ReturnType<typeof createVerificationService>;
