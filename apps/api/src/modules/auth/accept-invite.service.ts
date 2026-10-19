import { toDbInstant } from '@scheduler/scheduling';
import { ErrorCode } from '@scheduler/shared';
import type { InviteAcceptInput, InvitePreview } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { AppError, GoneError, ValidationError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import type { PasswordHasher } from '../../lib/password';
import { validatePasswordStrength } from '../../lib/password-policy';
import type { SessionService } from '../sessions/session.service';
import { inviteTokenHash } from '../team/invite-tokens';
import { toInvitePreview } from '../team/team.mapper';
import {
  InviteEmailMismatchError,
  InviteEmailTakenError,
  InviteUnavailableError,
} from '../team/team.repository';
import type { CoHostAccount, TeamRepository } from '../team/team.repository';

import type { AuthRequestContext, SignedIn } from './auth.service';
import { usernameFromEmail, withSuffix } from './google/username';
import { UniqueViolationError } from './user.repository';
import type { UserRecord } from './user.repository';

export interface AcceptInviteDeps {
  team: Pick<TeamRepository, 'findInvitePreview' | 'acceptInvite'>;
  sessions: Pick<SessionService, 'rotate'>;
  hasher: Pick<PasswordHasher, 'hash'>;
  /** The co-host's default schedule (same as a new owner's). */
  onCoHostCreated: (user: UserRecord) => Promise<void>;
  clock: Clock;
  logger: Logger;
}

/** What Google proved: the account and its verified email. */
export interface InviteGoogleIdentity {
  sub: string;
  email: string;
  name: string;
}

const inviteInvalid = () =>
  new GoneError(ErrorCode.INVITE_INVALID, 'This invite link is no longer valid');

const emailTaken = () =>
  new AppError(
    ErrorCode.EMAIL_TAKEN,
    409,
    'An account with this email already exists. Log in instead.',
  );

export const emailMismatch = () =>
  new AppError(
    ErrorCode.INVITE_EMAIL_MISMATCH,
    403,
    'Sign in with the Google account for the address this invite was sent to',
  );

const alreadySignedIn = () =>
  new AppError(ErrorCode.ALREADY_SIGNED_IN, 409, 'Log out first, then open the invite again');

/**
 * Phase 13 M0: invite acceptance is the only way to become a CO_HOST, and it works whether or
 * not plain sign-up is open. The emailed link proves the address, so the account is verified.
 */
export function createAcceptInviteService({
  team,
  sessions,
  hasher,
  onCoHostCreated,
  clock,
  logger,
}: AcceptInviteDeps) {
  const hashOf = (token: string) => {
    const hash = inviteTokenHash(token);
    if (hash === undefined) throw inviteInvalid();
    return hash;
  };

  /** Co-hosts have no public page (D1); the username only has to be unique. */
  async function claim(
    tokenHash: string,
    email: string | undefined,
    account: Omit<CoHostAccount, 'username'>,
  ): Promise<UserRecord> {
    const at = toDbInstant(clock.now());
    const attempt = (base: string) =>
      team.acceptInvite({
        tokenHash,
        at,
        account: { ...account, username: withSuffix(base) },
        ...(email === undefined ? {} : { expectEmail: email }),
      });
    const preview = await team.findInvitePreview(tokenHash, at);
    if (preview === null) throw inviteInvalid();
    if (email !== undefined && email.toLowerCase() !== preview.email.toLowerCase()) {
      throw emailMismatch();
    }
    const base = usernameFromEmail(preview.email);
    try {
      try {
        return await attempt(base);
      } catch (error) {
        if (!(error instanceof UniqueViolationError) || error.target !== 'username') throw error;
        return await attempt(base);
      }
    } catch (error) {
      if (error instanceof InviteUnavailableError) throw inviteInvalid();
      if (error instanceof InviteEmailMismatchError) throw emailMismatch();
      if (error instanceof UniqueViolationError && error.target === 'google') {
        throw new AppError(
          ErrorCode.GOOGLE_ALREADY_LINKED,
          409,
          'This Google account already belongs to another account',
        );
      }
      if (error instanceof InviteEmailTakenError || error instanceof UniqueViolationError) {
        throw emailTaken();
      }
      throw error;
    }
  }

  async function signIn(user: UserRecord, request: AuthRequestContext): Promise<SignedIn> {
    await onCoHostCreated(user);
    const session = await sessions.rotate(request.previousToken, user.id, request.meta);
    logger.info(
      { event: 'team.invite_accepted', userId: user.id, ownerId: user.teamOwnerId },
      'Co-host joined',
    );
    return { user, session };
  }

  return {
    async preview(token: string): Promise<InvitePreview> {
      const invite = await team.findInvitePreview(hashOf(token), toDbInstant(clock.now()));
      if (invite === null) throw inviteInvalid();
      return toInvitePreview(invite);
    },

    async accept(
      token: string,
      { name, password, timeZone }: InviteAcceptInput,
      request: AuthRequestContext & { signedIn: boolean },
    ): Promise<SignedIn> {
      if (request.signedIn) throw alreadySignedIn();
      const tokenHash = hashOf(token);
      const strength = validatePasswordStrength(password);
      if (!strength.ok) {
        throw new ValidationError('Invalid request', {
          details: { body: { formErrors: [], fieldErrors: { password: [strength.reason] } } },
        });
      }
      const passwordHash = await hasher.hash(password);
      const user = await claim(tokenHash, undefined, { name, timeZone, passwordHash });
      return signIn(user, request);
    },

    /** "Continue with Google": only the invited address may join, never another account. */
    async acceptWithGoogle(
      token: string,
      identity: InviteGoogleIdentity,
      timeZone: string,
      request: AuthRequestContext,
    ): Promise<SignedIn> {
      const user = await claim(hashOf(token), identity.email, {
        name: identity.name,
        timeZone,
        passwordHash: null,
        googleSub: identity.sub,
      });
      return signIn(user, request);
    },
  };
}

export type AcceptInviteService = ReturnType<typeof createAcceptInviteService>;
