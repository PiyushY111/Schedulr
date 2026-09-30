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
  /** Runs after the owner is created (M5: issue + send the verification email). */
  onOwnerCreated?: (user: UserRecord) => Promise<void>;
}

export interface SignedIn {
  user: UserRecord;
  session: CreatedSession;
}

/** Context from the request: the cookie the browser already had, plus client metadata. */
export interface AuthRequestContext {
  previousToken: string | undefined;
  meta: SessionMeta;
}

const ownerExists = () =>
  new AppError(ErrorCode.OWNER_EXISTS, 409, 'An owner account already exists');

/** The single owner means an email clash is still "owner exists"; only username is distinct. */
function signupConflict(target: UniqueTarget): AppError {
  if (target === 'username') {
    return new AppError(ErrorCode.USERNAME_TAKEN, 409, 'This username is taken');
  }
  return ownerExists();
}

const invalidCredentials = () =>
  new AppError(ErrorCode.INVALID_CREDENTIALS, 401, 'Email or password is incorrect');

export function createAuthService({
  users,
  sessions,
  hasher,
  lockout,
  logger,
  googleEnabled,
  onOwnerCreated = () => Promise.resolve(),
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
      // Postgres may name any violated index when signups race; an owner existing wins.
      throw (await users.ownerExists()) ? ownerExists() : signupConflict(error.target);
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

    const user = await users.findByEmail(email);
    // Always runs argon2 (dummy hash when there is no password) so timing reveals nothing.
    if (user === null || !(await hasher.verify(user.passwordHash, password))) {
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
    async setupStatus() {
      return { ownerExists: await users.ownerExists(), googleEnabled };
    },

    async signup(
      input: SignupInput,
      { previousToken, meta }: AuthRequestContext,
    ): Promise<SignedIn> {
      if (await users.ownerExists()) throw ownerExists();
      const user = await createOwner(input);
      const session = await sessions.rotate(previousToken, user.id, meta);
      logger.info({ event: 'auth.signup', userId: user.id }, 'Owner signed up');
      await onOwnerCreated(user);
      return { user, session };
    },

    async login(input: LoginInput, { previousToken, meta }: AuthRequestContext): Promise<SignedIn> {
      const user = await verifyCredentials(input);
      const session = await sessions.rotate(previousToken, user.id, meta);
      logger.info({ event: 'auth.login', userId: user.id }, 'Logged in');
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
