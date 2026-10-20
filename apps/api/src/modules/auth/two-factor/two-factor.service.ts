import { toDbInstant } from '@scheduler/scheduling';
import { ErrorCode } from '@scheduler/shared';
import type { TwoFactorSetup, TwoFactorStatus, TwoFactorVerifyInput } from '@scheduler/shared';
import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../../../lib/clock';
import { AppError, UnauthorizedError } from '../../../lib/errors';
import type { Logger } from '../../../lib/logger';
import type { PasswordHasher } from '../../../lib/password';
import { generateToken, hashToken } from '../../../lib/tokens';
import { emailKey } from '../../../middleware/rate-limit';
import type { AuthContext } from '../../sessions/auth-context';
import type { SessionService } from '../../sessions/session.service';
import { qrSvg } from '../../share/qr.service';
import type { AuthEmails, TwoFactorNotice } from '../auth-emails';
import type { AuthRequestContext, SignedIn, SignInResult } from '../auth.service';
import type { Lockout } from '../lockout';
import type { UserRecord, UserRepository } from '../user.repository';

import type { TwoFactorStore } from './challenge.store';
import { findRecoveryCode, generateRecoveryCodes, hashRecoveryCodes } from './recovery-codes';
import { generateTotpSecret, otpauthUri, verifyTotp } from './totp';
import type { TwoFactorRepository } from './two-factor.repository';

/** Wrong codes before a sign-in challenge is dropped (and the owner is emailed). */
export const MAX_CHALLENGE_FAILURES = 5;
/** After this many wrong codes the web app suggests checking the phone's clock. */
const CLOCK_HINT_AFTER = 2;

export interface TwoFactorServiceDeps {
  repository: TwoFactorRepository;
  store: TwoFactorStore;
  cipher: TokenCipher;
  hasher: PasswordHasher;
  users: Pick<UserRepository, 'findById'>;
  sessions: SessionService;
  /** Phase 8 per-email lockout: wrong codes count with wrong passwords. */
  lockout: Lockout;
  emails: Pick<AuthEmails, 'sendTwoFactorNotice'>;
  clock: Clock;
  logger: Logger;
  /** The name authenticator apps show next to the code. */
  issuer?: string;
}

/** AAD binds each ciphertext to its user and purpose (a copied value never decrypts elsewhere). */
const secretAad = (userId: string) => `user:${userId}:totp`;
const setupAad = (userId: string) => `user:${userId}:totp-setup`;

const invalidCode = (failures: number) =>
  new AppError(ErrorCode.TWO_FACTOR_INVALID, 401, 'That code is not right', {
    details: {
      attemptsLeft: Math.max(0, MAX_CHALLENGE_FAILURES - failures),
      checkClock: failures >= CLOCK_HINT_AFTER,
    },
  });
const challengeExpired = () =>
  new AppError(ErrorCode.TWO_FACTOR_CHALLENGE_EXPIRED, 401, 'Sign in again to continue');
const notEnabled = () =>
  new AppError(ErrorCode.TWO_FACTOR_NOT_ENABLED, 409, 'Two-factor sign-in is not on');
const alreadyEnabled = () =>
  new AppError(ErrorCode.TWO_FACTOR_ALREADY_ENABLED, 409, 'Two-factor sign-in is already on');
const setupExpired = () =>
  new AppError(ErrorCode.TWO_FACTOR_SETUP_EXPIRED, 409, 'Setup expired: start again');
const locked = (seconds: number) =>
  new AppError(ErrorCode.ACCOUNT_LOCKED, 429, 'Too many failed attempts. Try later.', {
    headers: { 'Retry-After': String(seconds) },
  });

type SecondFactor = { method: 'totp' } | { method: 'recovery'; codesLeft: number };

/**
 * F01: TOTP two-factor sign-in with recovery codes. Owns the challenge after the first factor,
 * step-up for sensitive changes, and turning 2FA on and off. Never returns or logs a secret or
 * a code after setup.
 */
export function createTwoFactorService({
  repository,
  store,
  cipher,
  hasher,
  users,
  sessions,
  lockout,
  emails,
  clock,
  logger,
  issuer = 'Schedulr',
}: TwoFactorServiceDeps) {
  const now = () => toDbInstant(clock.now());

  /** Email failures must never undo a security change that already happened. */
  async function notify(user: UserRecord, notice: TwoFactorNotice, eventId: string) {
    try {
      await emails.sendTwoFactorNotice(user, notice, eventId);
    } catch (error) {
      logger.error(
        { err: error, userId: user.id, notice: notice.event },
        'Could not queue 2FA notice',
      );
    }
  }

  async function requireUser(userId: string): Promise<UserRecord> {
    const user = await users.findById(userId);
    if (user?.deactivatedAt !== null) throw new UnauthorizedError();
    return user;
  }

  async function enabledSecret(userId: string): Promise<string> {
    const state = await repository.state(userId);
    const secretEncrypted = state?.secretEncrypted ?? null;
    if (secretEncrypted === null) throw notEnabled();
    return cipher.decrypt(secretEncrypted, secretAad(userId));
  }

  /** A TOTP code whose step was never accepted before (replay guard), or a recovery code. */
  async function checkSecondFactor(
    user: UserRecord,
    input: TwoFactorVerifyInput,
  ): Promise<SecondFactor | null> {
    if ('code' in input) {
      const step = verifyTotp(await enabledSecret(user.id), input.code, clock.now());
      if (step === null || !(await repository.claimStep(user.id, step))) return null;
      return { method: 'totp' };
    }
    const stored = await repository.unusedCodes(user.id);
    const codeId = await findRecoveryCode(hasher, stored, input.recoveryCode);
    if (codeId === null || !(await repository.useCode(codeId, now()))) return null;
    return { method: 'recovery', codesLeft: await repository.countUnusedCodes(user.id) };
  }

  /** Shares the login lockout: claims an attempt first, so parallel guesses cannot slip past. */
  async function reserveAttempt(user: UserRecord) {
    const lockedForSec = await lockout.reserve(emailKey(user.email));
    if (lockedForSec > 0) {
      logger.info({ event: 'auth.2fa.lockout', userId: user.id }, '2FA refused: locked');
      throw locked(lockedForSec);
    }
  }

  async function newCodes(): Promise<{ codes: string[]; hashes: string[] }> {
    const codes = generateRecoveryCodes();
    return { codes, hashes: await hashRecoveryCodes(hasher, codes) };
  }

  /** After a change to 2FA, a new session: its cached view of the account must not be stale. */
  async function freshSession(
    user: UserRecord,
    { previousToken, meta }: AuthRequestContext,
    stepUp: boolean,
  ): Promise<SignedIn> {
    const session = await sessions.rotate(previousToken, user.id, meta, { stepUp });
    return { user: await requireUser(user.id), session };
  }

  /** The sign-in gate (auth, password reset, Google): a session, or a challenge with 2FA on. */
  async function completeSignIn(
    user: UserRecord,
    request: AuthRequestContext,
  ): Promise<SignInResult> {
    if (user.totpEnabledAt === null) {
      const session = await sessions.rotate(request.previousToken, user.id, request.meta);
      return { user, session };
    }
    return { user, challengeToken: await store.createChallenge(user.id) };
  }

  return {
    completeSignIn,

    async status(auth: AuthContext): Promise<TwoFactorStatus> {
      const state = await repository.state(auth.userId);
      const enabledAt = state?.enabledAt ?? null;
      return {
        enabled: enabledAt !== null,
        enabledAt: enabledAt?.toISOString() ?? null,
        recoveryCodesLeft: enabledAt === null ? 0 : await repository.countUnusedCodes(auth.userId),
      };
    },

    /** A new secret for the authenticator app, kept (encrypted) in Redis until confirmed. */
    async beginSetup(auth: AuthContext): Promise<TwoFactorSetup> {
      const user = await requireUser(auth.userId);
      if (user.totpEnabledAt !== null) throw alreadyEnabled();
      const secret = generateTotpSecret();
      await store.saveSetup(user.id, cipher.encrypt(secret, setupAad(user.id)));
      const uri = otpauthUri({ secret, account: user.email, issuer });
      return { otpauthUri: uri, secret, qrSvg: await qrSvg(uri) };
    },

    /**
     * Confirms the app works (a valid code for the pending secret), turns 2FA on, signs out every
     * other device, and returns the recovery codes: the only time they are ever shown.
     */
    async enable(
      auth: AuthContext,
      code: string,
      request: AuthRequestContext,
    ): Promise<SignedIn & { recoveryCodes: string[] }> {
      const user = await requireUser(auth.userId);
      if (user.totpEnabledAt !== null) throw alreadyEnabled();
      const pending = await store.getSetup(user.id);
      if (pending === null) throw setupExpired();
      const secret = cipher.decrypt(pending, setupAad(user.id));
      const step = verifyTotp(secret, code, clock.now());
      if (step === null) throw invalidCode(0);

      const { codes, hashes } = await newCodes();
      const enabled = await repository.enable(user.id, {
        secretEncrypted: cipher.encrypt(secret, secretAad(user.id)),
        enabledAt: now(),
        usedStep: step,
        codeHashes: hashes,
      });
      if (!enabled) throw alreadyEnabled();
      await store.clearSetup(user.id);
      await sessions.revokeAllForUser(user.id);
      const signedIn = await freshSession(user, request, true);
      logger.info({ event: 'auth.2fa.enabled', userId: user.id }, 'Two-factor sign-in turned on');
      await notify(user, { event: 'enabled' }, generateToken());
      return { ...signedIn, recoveryCodes: codes };
    },

    /**
     * The second step of a sign-in. A wrong code counts against the challenge (5 → dropped, one
     * email) and the per-email lockout; a right one ends the challenge and starts a session with
     * a new id.
     */
    async verifyChallenge(
      token: string | undefined,
      input: TwoFactorVerifyInput,
      request: AuthRequestContext,
    ): Promise<SignedIn> {
      const challenge = token === undefined ? null : await store.getChallenge(token);
      if (token === undefined || challenge === null) throw challengeExpired();
      const user = await users.findById(challenge.userId);
      if (user?.deactivatedAt !== null || user.totpEnabledAt === null) {
        await store.finishChallenge(token);
        throw challengeExpired();
      }
      await reserveAttempt(user);

      const factor = await checkSecondFactor(user, input);
      if (factor === null) {
        await lockout.recordFailure(emailKey(user.email));
        const failures = await store.recordChallengeFailure(token);
        logger.info({ event: 'auth.2fa.failed', userId: user.id, failures }, 'Wrong 2FA code');
        if (failures >= MAX_CHALLENGE_FAILURES || failures === 0) {
          // Only the request that removes it sends the email: once per challenge.
          if (await store.finishChallenge(token)) {
            logger.info({ event: 'auth.2fa.lockout', userId: user.id }, '2FA challenge dropped');
            await notify(user, { event: 'too-many-attempts' }, hashToken(token).slice(0, 32));
          }
          throw challengeExpired();
        }
        throw invalidCode(failures);
      }

      if (!(await store.finishChallenge(token))) throw challengeExpired();
      await lockout.reset(emailKey(user.email));
      const session = await sessions.rotate(request.previousToken, user.id, request.meta, {
        stepUp: true,
      });
      logger.info(
        { event: 'auth.2fa.verified', userId: user.id, method: factor.method },
        'Signed in with 2FA',
      );
      if (factor.method === 'recovery') {
        logger.info({ event: 'auth.2fa.recovery_used', userId: user.id }, 'Recovery code used');
        await notify(
          user,
          { event: 'recovery-code-used', recoveryCodesLeft: factor.codesLeft },
          generateToken(),
        );
      }
      return { user, session };
    },

    /** "Confirm with your code": a new session marked as stepped up for the next 10 minutes. */
    async stepUp(auth: AuthContext, code: string, request: AuthRequestContext): Promise<SignedIn> {
      const user = await requireUser(auth.userId);
      if (user.totpEnabledAt === null) throw notEnabled();
      await reserveAttempt(user);
      if ((await checkSecondFactor(user, { code })) === null) {
        await lockout.recordFailure(emailKey(user.email));
        logger.info({ event: 'auth.2fa.failed', userId: user.id, step: 'step-up' }, 'Wrong code');
        throw invalidCode(0);
      }
      await lockout.reset(emailKey(user.email));
      logger.info({ event: 'auth.2fa.step_up', userId: user.id }, 'Stepped up with 2FA');
      return freshSession(user, request, true);
    },

    /** New codes; every old one stops working. Needs step-up (route). */
    async regenerateRecoveryCodes(auth: AuthContext): Promise<string[]> {
      const user = await requireUser(auth.userId);
      if (user.totpEnabledAt === null) throw notEnabled();
      const { codes, hashes } = await newCodes();
      await repository.replaceCodes(user.id, hashes);
      logger.info(
        { event: 'auth.2fa.recovery_regenerated', userId: user.id },
        'New recovery codes',
      );
      return codes;
    },

    /** Turns 2FA off (secret and codes deleted). Needs step-up (route), so a stolen session cannot. */
    async disable(auth: AuthContext, request: AuthRequestContext): Promise<SignedIn> {
      const user = await requireUser(auth.userId);
      if (!(await repository.disable(user.id))) throw notEnabled();
      const signedIn = await freshSession(user, request, false);
      logger.info({ event: 'auth.2fa.disabled', userId: user.id }, 'Two-factor sign-in turned off');
      await notify(user, { event: 'disabled' }, generateToken());
      return signedIn;
    },
  };
}

export type TwoFactorService = ReturnType<typeof createTwoFactorService>;
