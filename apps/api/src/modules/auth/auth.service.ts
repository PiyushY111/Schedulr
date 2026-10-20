import { createHash } from 'node:crypto';

import { ErrorCode } from '@scheduler/shared';
import type { LoginInput, SignupInput } from '@scheduler/shared';

import { AppError, UnauthorizedError, ValidationError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import type { PasswordHasher } from '../../lib/password';
import { validatePasswordStrength } from '../../lib/password-policy';
import { emailKey } from '../../middleware/rate-limit';
import type { AuthContext } from '../sessions/auth-context';
import type { CreatedSession, SessionMeta, SessionService } from '../sessions/session.service';

import type { Lockout } from './lockout';
import { UniqueViolationError } from './user.repository';
import type { UniqueTarget, UserRecord, UserRepository } from './user.repository';

export interface AuthServiceDeps {
  users: UserRepository;
  sessions: SessionService;
  hasher: PasswordHasher;
  lockout: Lockout;
  logger: Logger;
  googleEnabled: boolean;
  /** Multi-user: SIGNUP_MODE is `open`. */
  signupOpen: boolean;
  /** Runs after the owner is created (M5: issue + send the verification email). */
  onOwnerCreated?: (user: UserRecord) => Promise<void>;
  /** F01: after the password, a session, or a 2FA challenge when the account has it on. */
  completeSignIn?: CompleteSignIn;
}

export interface SignedIn {
  user: UserRecord;
  session: CreatedSession;
}

/** F01: the password (or Google, or a reset) was right; a 2FA code must follow. */
export interface PendingTwoFactor {
  user: UserRecord;
  /** The challenge cookie's value. Only its hash is stored. */
  challengeToken: string;
}

export type SignInResult = SignedIn | PendingTwoFactor;

export const isPendingTwoFactor = (result: SignInResult): result is PendingTwoFactor =>
  'challengeToken' in result;

/** Turns a proven first factor into a session or, with 2FA on, a challenge (two-factor module). */
export type CompleteSignIn = (
  user: UserRecord,
  request: AuthRequestContext,
) => Promise<SignInResult>;

/** Context from the request: the cookie the browser already had, plus client metadata. */
export interface AuthRequestContext {
  previousToken: string | undefined;
  meta: SessionMeta;
}

const signupClosed = () =>
  new AppError(ErrorCode.SIGNUP_CLOSED, 403, 'Sign-up is closed right now');

/** Multi-user: a clash names what is taken. An unnamed index is the email (the likelier one). */
function signupConflict(target: UniqueTarget): AppError {
  if (target === 'username') {
    return new AppError(ErrorCode.USERNAME_TAKEN, 409, 'This username is taken');
  }
  return new AppError(
    ErrorCode.EMAIL_TAKEN,
    409,
    'An account with this email already exists. Log in instead.',
  );
}

const invalidCredentials = () =>
  new AppError(ErrorCode.INVALID_CREDENTIALS, 401, 'Email or password is incorrect');

const IP_HASH_CHARS = 16;
/** For audit lines: enough to correlate attempts, never the address itself. */
const hashIp = (ip: string | undefined) =>
  createHash('sha256')
    .update(ip ?? 'unknown')
    .digest('hex')
    .slice(0, IP_HASH_CHARS);

export function createAuthService({
  users,
  sessions,
  hasher,
  lockout,
  logger,
  googleEnabled,
  signupOpen,
  onOwnerCreated = () => Promise.resolve(),
  completeSignIn = async (user, { previousToken, meta }) => ({
    user,
    session: await sessions.rotate(previousToken, user.id, meta),
  }),
}: AuthServiceDeps) {
  async function createOwner(input: SignupInput): Promise<UserRecord> {
    const strength = validatePasswordStrength(input.password);
    if (!strength.ok) {
      throw new ValidationError('Invalid request', {
        details: { body: { formErrors: [], fieldErrors: { password: [strength.reason] } } },
      });
    }
    const { password, ...profile } = input;
    try {
      return await users.createOwner({ ...profile, passwordHash: await hasher.hash(password) });
    } catch (error) {
      if (!(error instanceof UniqueViolationError)) throw error;
      throw signupConflict(error.target);
    }
  }

  async function verifyCredentials({ email, password }: LoginInput): Promise<UserRecord> {
    const key = emailKey(email);
    const lockedForSec = await lockout.reserve(key);
    if (lockedForSec > 0) {
      logger.info({ event: 'auth.login_locked', emailHash: key }, 'Login refused: locked');
      throw new AppError(ErrorCode.ACCOUNT_LOCKED, 429, 'Too many failed attempts. Try later.', {
        headers: { 'Retry-After': String(lockedForSec) },
      });
    }

    const found = await users.findByEmail(email);
    // Phase 13: a removed co-host looks like an unknown account (still hashed, same timing).
    const user = found?.deactivatedAt === null ? found : null;
    // Always runs argon2 (dummy hash when there is no password) so timing reveals nothing.
    if (!(await hasher.verify(user?.passwordHash ?? null, password)) || user === null) {
      await lockout.recordFailure(key);
      logger.info({ event: 'auth.login_failed', emailHash: key }, 'Login failed');
      throw invalidCredentials();
    }

    await lockout.reset(key);
    if (user.passwordHash !== null) await upgradeHash(user.id, user.passwordHash, password);
    return user;
  }

  /** Best effort: a failed upgrade must not turn a correct password into an error. */
  async function upgradeHash(userId: string, current: string, password: string) {
    if (!hasher.needsRehash(current)) return;
    try {
      await users.updatePasswordHash(userId, await hasher.hash(password), current);
    } catch (error) {
      logger.warn({ err: error, userId }, 'Password rehash failed; keeping the old hash');
    }
  }

  return {
    setupStatus() {
      return Promise.resolve({ signupOpen, googleEnabled });
    },

    async signup(
      input: SignupInput,
      { previousToken, meta }: AuthRequestContext,
    ): Promise<SignedIn> {
      if (!signupOpen) throw signupClosed();
      const user = await createOwner(input);
      const session = await sessions.rotate(previousToken, user.id, meta);
      logger.info({ event: 'auth.signup', userId: user.id }, 'Owner signed up');
      await onOwnerCreated(user);
      return { user, session };
    },

    async login(input: LoginInput, request: AuthRequestContext): Promise<SignInResult> {
      const user = await verifyCredentials(input);
      const result = await completeSignIn(user, request);
      const twoFactor = isPendingTwoFactor(result);
      logger.info(
        { event: twoFactor ? 'auth.login.password_ok' : 'auth.login', userId: user.id },
        twoFactor ? 'Password accepted; waiting for the 2FA code' : 'Logged in',
      );
      return result;
    },

    /**
     * Phase 8 M3: prove identity again with the password before a sensitive change. Shares the
     * login lockout (per email) and rotates the session, so the new one is "recent" and a stolen
     * old cookie dies with it. Google-only owners re-auth through Google instead.
     */
    async reauthenticate(
      auth: AuthContext,
      password: string,
      { previousToken, meta }: AuthRequestContext,
    ): Promise<SignedIn> {
      const owner = await users.findById(auth.userId);
      if (owner === null) throw new UnauthorizedError();
      if (owner.passwordHash === null) {
        throw new AppError(
          ErrorCode.PASSWORD_REQUIRED,
          400,
          'This account signs in with Google: confirm it is you with Google',
        );
      }
      const audit = { userId: owner.id, ipHash: hashIp(meta.ip) };
      let user: UserRecord;
      try {
        user = await verifyCredentials({ email: owner.email, password });
      } catch (error) {
        logger.info({ event: 'auth.reauth.failure', ...audit }, 'Re-authentication failed');
        throw error;
      }
      if (user.id !== owner.id) throw invalidCredentials();
      const session = await sessions.rotate(previousToken, user.id, meta);
      logger.info({ event: 'auth.reauth.success', ...audit }, 'Re-authenticated');
      return { user, session };
    },

    /** Idempotent: logging out without a session is fine. */
    async logout(auth: AuthContext | undefined): Promise<void> {
      if (auth === undefined) return;
      await sessions.revokeSession(auth.sessionId);
      logger.info({ event: 'auth.logout', userId: auth.userId }, 'Logged out');
    },

    async me(auth: AuthContext): Promise<UserRecord> {
      const user = await users.findById(auth.userId);
      if (user === null) throw new UnauthorizedError();
      return user;
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
