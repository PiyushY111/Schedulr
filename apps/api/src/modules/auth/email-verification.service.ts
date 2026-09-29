import { ErrorCode } from '@scheduler/shared';

import { AppError, UnauthorizedError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import type { AuthContext } from '../sessions/auth-context';
import type { VerificationService } from '../verification/verification.service';

import type { AuthEmails } from './auth-emails';
import type { UserRecord, UserRepository } from './user.repository';

export const tokenInvalid = () =>
  new AppError(ErrorCode.TOKEN_INVALID, 400, 'This link is invalid or has expired');

export interface EmailVerificationServiceDeps {
  users: UserRepository;
  verification: VerificationService;
  emails: AuthEmails;
  logger: Logger;
}

export function createEmailVerificationService({
  users,
  verification,
  emails,
  logger,
}: EmailVerificationServiceDeps) {
  return {
    async verify(token: string): Promise<UserRecord> {
      const user = await verification.verifyEmail(token);
      if (user === null) throw tokenInvalid();
      logger.info({ event: 'auth.email_verified', userId: user.id }, 'Email verified');
      return user;
    },

    /** A new link (invalidating the old one); a no-op once the email is verified. */
    async resend(auth: AuthContext): Promise<void> {
      const user = await users.findById(auth.userId);
      if (user === null) throw new UnauthorizedError();
      if (user.emailVerifiedAt !== null) return;
      await emails.sendVerification(user);
    },
  };
}

export type EmailVerificationService = ReturnType<typeof createEmailVerificationService>;
