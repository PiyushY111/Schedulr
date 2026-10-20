import type { ResetPasswordInput } from '@scheduler/shared';

import { ValidationError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import type { PasswordHasher } from '../../lib/password';
import { validatePasswordStrength } from '../../lib/password-policy';
import { generateToken } from '../../lib/tokens';
import { emailKey } from '../../middleware/rate-limit';
import type { SessionService } from '../sessions/session.service';
import type { VerificationService } from '../verification/verification.service';

import type { AuthEmails } from './auth-emails';
import type { AuthRequestContext, CompleteSignIn, SignInResult } from './auth.service';
import { tokenInvalid } from './email-verification.service';
import type { Lockout } from './lockout';
import type { UserRepository } from './user.repository';

export interface PasswordResetServiceDeps {
  users: UserRepository;
  verification: VerificationService;
  sessions: SessionService;
  hasher: PasswordHasher;
  lockout: Lockout;
  emails: AuthEmails;
  logger: Logger;
  /** F01: with 2FA on, a reset leads to the code step, not straight into the account. */
  completeSignIn?: CompleteSignIn;
}

export function createPasswordResetService({
  users,
  verification,
  sessions,
  hasher,
  lockout,
  emails,
  logger,
  completeSignIn = async (user, { previousToken, meta }) => ({
    user,
    session: await sessions.rotate(previousToken, user.id, meta),
  }),
}: PasswordResetServiceDeps) {
  return {
    /**
     * Emails a reset link if the account exists. Run after the 202 is sent (controller), so the
     * response is identical in shape and timing whether or not the email is known.
     */
    async requestReset(email: string): Promise<void> {
      const user = await users.findByEmail(email);
      // Phase 13: a removed co-host cannot reset their way back in.
      if (user?.deactivatedAt !== null) return;
      await emails.sendPasswordReset(user);
      logger.info({ event: 'auth.reset_requested', userId: user.id }, 'Password reset requested');
    },

    async reset(
      { token, password }: ResetPasswordInput,
      request: AuthRequestContext,
    ): Promise<SignInResult> {
      // Checked before consuming, so a weak password leaves the link usable.
      const strength = validatePasswordStrength(password);
      if (!strength.ok) {
        throw new ValidationError('Invalid request', {
          details: { body: { formErrors: [], fieldErrors: { password: [strength.reason] } } },
        });
      }

      // Cheap pre-check, so a stream of bogus tokens costs no argon2 work.
      if (!(await verification.isUsable(token, 'PASSWORD_RESET'))) throw tokenInvalid();
      const result = await verification.resetPassword(token, await hasher.hash(password));
      if (result === null) throw tokenInvalid();
      const { user, revokedSessionHashes } = result;

      await sessions.forgetRevoked(revokedSessionHashes);
      // Also catches a session created between the transaction and now (old-password login race).
      await sessions.revokeAllForUser(user.id);
      // A reset proves the inbox, not the second factor: 2FA stays on and still applies.
      const signIn = await completeSignIn(user, request);
      await lockout.reset(emailKey(user.email));
      logger.info({ event: 'auth.password_reset', userId: user.id }, 'Password reset');
      try {
        await emails.sendPasswordChanged(user, generateToken());
      } catch (error) {
        logger.error({ err: error, userId: user.id }, 'Could not queue password-changed notice');
      }
      return signIn;
    },
  };
}

export type PasswordResetService = ReturnType<typeof createPasswordResetService>;
