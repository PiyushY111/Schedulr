import type { ChangeEmailInput, ChangePasswordInput } from '@scheduler/shared';
import { ErrorCode } from '@scheduler/shared';

import { AppError, NotFoundError, UnauthorizedError, ValidationError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import type { PasswordHasher } from '../../lib/password';
import { validatePasswordStrength } from '../../lib/password-policy';
import { generateToken } from '../../lib/tokens';
import { emailKey } from '../../middleware/rate-limit';
import type { AuthEmails } from '../auth/auth-emails';
import { tokenInvalid } from '../auth/email-verification.service';
import type { Lockout } from '../auth/lockout';
import type { UserRecord, UserRepository } from '../auth/user.repository';
import type { AuthContext } from '../sessions/auth-context';
import type { SessionService } from '../sessions/session.service';
import type { VerificationService } from '../verification/verification.service';

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export interface SessionView {
  id: string;
  userAgent: string | null;
  ipPrefix: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  current: boolean;
}

export interface AccountServiceDeps {
  users: UserRepository;
  sessions: SessionService;
  verification: VerificationService;
  hasher: PasswordHasher;
  lockout: Lockout;
  emails: AuthEmails;
  logger: Logger;
}

const emailTaken = () => new AppError(ErrorCode.EMAIL_TAKEN, 409, 'This email is already in use');

export function createAccountService({
  users,
  sessions,
  verification,
  hasher,
  lockout,
  emails,
  logger,
}: AccountServiceDeps) {
  async function currentUser(auth: AuthContext): Promise<UserRecord> {
    const user = await users.findById(auth.userId);
    if (user === null) throw new UnauthorizedError();
    return user;
  }

  /**
   * Re-checks the password before a sensitive change. Failures count towards the same lockout
   * as login, so this endpoint cannot be used to brute-force the password.
   */
  async function confirmPassword(user: UserRecord, password: string | undefined): Promise<void> {
    if (user.passwordHash === null) return; // Google-only: nothing to confirm (M6)
    const key = emailKey(user.email);
    const lockedForSec = await lockout.reserve(key);
    if (lockedForSec > 0) {
      throw new AppError(ErrorCode.ACCOUNT_LOCKED, 429, 'Too many failed attempts. Try later.', {
        headers: { 'Retry-After': String(lockedForSec) },
      });
    }
    const ok = password !== undefined && (await hasher.verify(user.passwordHash, password));
    if (!ok) {
      await lockout.recordFailure(key);
      throw new AppError(ErrorCode.INVALID_CREDENTIALS, 400, 'Current password is incorrect');
    }
    await lockout.reset(key);
  }

  async function bestEffort(label: string, userId: string, send: () => Promise<void>) {
    try {
      await send();
    } catch (error) {
      logger.error({ err: error, userId }, `Could not queue ${label}`);
    }
  }

  return {
    async listSessions(auth: AuthContext): Promise<SessionView[]> {
      const active = await sessions.listActive(auth.userId);
      return active.map((session) => ({ ...session, current: session.id === auth.sessionId }));
    },

    async revokeSession(auth: AuthContext, sessionId: string): Promise<void> {
      if (sessionId === auth.sessionId) {
        throw new ValidationError('Use logout to end the current session');
      }
      if (!UUID.test(sessionId) || !(await sessions.revokeOwned(auth.userId, sessionId))) {
        throw new NotFoundError('Session not found');
      }
      logger.info({ event: 'account.session_revoked', userId: auth.userId }, 'Session revoked');
    },

    async revokeOthers(auth: AuthContext): Promise<{ revoked: number }> {
      const revoked = await sessions.revokeAllExcept(auth.userId, auth.sessionId);
      logger.info(
        { event: 'account.sessions_revoked', userId: auth.userId, revoked },
        'Signed out other devices',
      );
      return { revoked };
    },

    /** Google-only owners may set a first password without a current one. */
    async changePassword(auth: AuthContext, { currentPassword, newPassword }: ChangePasswordInput) {
      const user = await currentUser(auth);
      await confirmPassword(user, currentPassword);
      const strength = validatePasswordStrength(newPassword);
      if (!strength.ok) {
        throw new ValidationError('Invalid request', {
          details: { body: { formErrors: [], fieldErrors: { newPassword: [strength.reason] } } },
        });
      }
      await users.setPassword(user.id, await hasher.hash(newPassword), new Date());
      await sessions.revokeAllExcept(user.id, auth.sessionId);
      logger.info({ event: 'account.password_changed', userId: user.id }, 'Password changed');
      await bestEffort('password-changed notice', user.id, () =>
        emails.sendPasswordChanged(user, generateToken()),
      );
    },

    async requestEmailChange(auth: AuthContext, { newEmail, currentPassword }: ChangeEmailInput) {
      const user = await currentUser(auth);
      await confirmPassword(user, currentPassword);
      if (newEmail === user.email) throw emailTaken();
      const holder = await users.findByEmail(newEmail);
      if (holder !== null && holder.id !== user.id) throw emailTaken();
      await emails.sendEmailChange(user, newEmail);
      logger.info(
        { event: 'account.email_change_requested', userId: user.id },
        'Email change requested',
      );
    },

    async confirmEmailChange(auth: AuthContext, token: string): Promise<UserRecord> {
      const result = await verification.changeEmail(token, auth.userId);
      if (result.status === 'invalid') throw tokenInvalid();
      if (result.status === 'taken') throw emailTaken();
      const { user, previousEmail } = result;
      logger.info({ event: 'account.email_changed', userId: user.id }, 'Email changed');
      await bestEffort('email-changed notice', user.id, () =>
        emails.sendEmailChangedNotice(previousEmail, user, generateToken()),
      );
      return user;
    },
  };
}

export type AccountService = ReturnType<typeof createAccountService>;
