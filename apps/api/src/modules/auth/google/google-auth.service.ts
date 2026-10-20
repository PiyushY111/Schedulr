import { GoogleIdentityError } from '@scheduler/integrations';
import type { GoogleIdentity, GoogleIdentityClient } from '@scheduler/integrations';
import { displayNameSchema, ErrorCode, timeZoneSchema } from '@scheduler/shared';

import { AppError, NotFoundError, UnauthorizedError, ValidationError } from '../../../lib/errors';
import type { Logger } from '../../../lib/logger';
import type { AuthContext } from '../../sessions/auth-context';
import type { CreatedSession, SessionService } from '../../sessions/session.service';
import type { AcceptInviteService } from '../accept-invite.service';
import { isPendingTwoFactor } from '../auth.service';
import type { AuthRequestContext, CompleteSignIn } from '../auth.service';
import { UniqueViolationError } from '../user.repository';
import type { UserRecord, UserRepository } from '../user.repository';

import type { GoogleIntent, OAuthStateStore, SavedOAuthState } from './oauth-state.store';
import { safeNext } from './safe-next';
import { usernameFromEmail, withSuffix } from './username';

/** Codes shown to the web app as `?error=`; never provider messages. */
export type GoogleErrorCode =
  | 'oauth_state'
  | 'oauth_denied'
  | 'oauth_failed'
  | 'email_unverified'
  | 'owner_exists'
  /** Multi-user: an account already uses this email (sign in, then link Google in Settings). */
  | 'email_exists'
  | 'signup_closed'
  | 'google_not_linked'
  | 'google_already_linked'
  /** Phase 8 M3: linking Google needs a recent sign-in first. */
  | 'reauth_required'
  /** Phase 8 M3: Google re-auth did not prove a fresh sign-in by the linked account. */
  | 'reauth_failed'
  /** Phase 13: the Google account is not the invited address. */
  | 'invite_email_mismatch'
  /** Phase 13: the invite is used, revoked or expired. */
  | 'invite_invalid'
  /** Phase 13: accepting an invite needs a signed-out browser. */
  | 'already_signed_in';

/** Google's `auth_time` must be at most this old for a re-auth to count. */
export const GOOGLE_REAUTH_MAX_AGE_MS = 5 * 60_000;

export type GoogleCallbackResult =
  | { kind: 'signed-in'; session: CreatedSession; next: string }
  /** F01: Google proved the first factor; the 2FA page asks for the code. */
  | { kind: 'two-factor'; challengeToken: string; next: string }
  | { kind: 'linked'; next: string }
  | {
      kind: 'failed';
      error: GoogleErrorCode;
      intent: GoogleIntent | undefined;
      /** Where to show the error instead of the intent's usual page (the invite page). */
      page?: string;
    };

export interface GoogleStartInput {
  intent: GoogleIntent;
  next: string | undefined;
  timeZone: string | undefined;
  auth: AuthContext | undefined;
  /** Phase 13: required for the invite intent. */
  inviteToken?: string | undefined;
}

export interface GoogleCallbackInput {
  /** The callback URL as Google sent it (code, state, iss…), rebuilt on GOOGLE_REDIRECT_URI. */
  callbackUrl: URL;
  state: string | undefined;
  /** The `oauth_state` cookie: binds the callback to the browser that started the flow. */
  cookieState: string | undefined;
  providerError: string | undefined;
  auth: AuthContext | undefined;
  request: AuthRequestContext;
}

export interface GoogleAuthServiceDeps {
  google: GoogleIdentityClient | undefined;
  states: OAuthStateStore;
  users: UserRepository;
  sessions: SessionService;
  logger: Logger;
  now?: () => Date;
  /** Multi-user: SIGNUP_MODE is `open`. */
  signupOpen?: boolean;
  /** Runs after a Google signup creates the owner (M4: the default schedule). */
  onOwnerCreated?: (user: UserRecord) => Promise<void>;
  /** Phase 13: co-host invite acceptance (the only way Google creates a co-host). */
  acceptInvite?: Pick<AcceptInviteService, 'acceptWithGoogle'>;
  /** F01: a Google login of an account with 2FA goes through the same challenge as a password. */
  completeSignIn?: CompleteSignIn;
}

/** AppError codes from invite acceptance → the codes the web app shows. */
const INVITE_FAILURES: Readonly<Record<string, GoogleErrorCode>> = {
  [ErrorCode.INVITE_EMAIL_MISMATCH]: 'invite_email_mismatch',
  [ErrorCode.INVITE_INVALID]: 'invite_invalid',
  [ErrorCode.EMAIL_TAKEN]: 'email_exists',
  [ErrorCode.GOOGLE_ALREADY_LINKED]: 'google_already_linked',
};

/** The accept page, where invite errors are shown. */
const invitePage = (token: string) => `/auth/invite/${encodeURIComponent(token)}`;

const failed = (error: GoogleErrorCode, intent?: GoogleIntent): GoogleCallbackResult => ({
  kind: 'failed',
  error,
  intent,
});

/** Google sign-in by intent (decision D4): no auto-linking by email, ever. */
export function createGoogleAuthService({
  google,
  states,
  users,
  sessions,
  logger,
  now = () => new Date(),
  signupOpen = true,
  onOwnerCreated = () => Promise.resolve(),
  acceptInvite,
  completeSignIn,
}: GoogleAuthServiceDeps) {
  const requireGoogle = () => {
    if (google === undefined) throw new NotFoundError('Google sign-in is not configured');
    return google;
  };

  async function signUp(
    identity: GoogleIdentity,
    saved: SavedOAuthState,
    request: AuthRequestContext,
  ) {
    if (!signupOpen) return failed('signup_closed', 'signup');
    const email = identity.email.toLowerCase();
    // Never link by email (D4): an existing account signs in and links Google from Settings.
    if ((await users.findByEmail(email)) !== null) return failed('email_exists', 'signup');
    const name = displayNameSchema.safeParse(identity.name ?? '');
    const timeZone = timeZoneSchema.safeParse(saved.timeZone ?? '');
    const create = (username: string) =>
      users.createOwner({
        email,
        passwordHash: null,
        googleSub: identity.sub,
        emailVerifiedAt: now(),
        name: name.success ? name.data : usernameFromEmail(email),
        username,
        timeZone: timeZone.success ? timeZone.data : 'UTC',
      });
    let user: UserRecord;
    try {
      user = await create(usernameFromEmail(email));
    } catch (error) {
      if (!(error instanceof UniqueViolationError)) throw error;
      // Another page already has this name: one retry with a random suffix.
      if (error.target !== 'username') return failed('email_exists', 'signup');
      try {
        user = await create(withSuffix(usernameFromEmail(email)));
      } catch (retry) {
        if (retry instanceof UniqueViolationError) return failed('email_exists', 'signup');
        throw retry;
      }
    }
    logger.info({ event: 'auth.signup_google', userId: user.id }, 'Owner signed up with Google');
    await onOwnerCreated(user);
    return signedIn(user, saved, request);
  }

  /**
   * Phase 13: never creates a user without a valid invite, and only for the invited address
   * (checked against the verified Google email inside the claim). Works with sign-up closed.
   */
  async function joinByInvite(
    identity: GoogleIdentity,
    saved: SavedOAuthState,
    auth: AuthContext | undefined,
    request: AuthRequestContext,
  ): Promise<GoogleCallbackResult> {
    const token = saved.inviteToken ?? '';
    const fail = (error: GoogleErrorCode) => ({
      ...failed(error, 'invite'),
      page: invitePage(token),
    });
    if (acceptInvite === undefined || token === '') return failed('oauth_state', 'invite');
    if (auth !== undefined) return fail('already_signed_in');
    const email = identity.email.toLowerCase();
    const name = displayNameSchema.safeParse(identity.name ?? '');
    const timeZone = timeZoneSchema.safeParse(saved.timeZone ?? '');
    try {
      const { session } = await acceptInvite.acceptWithGoogle(
        token,
        { sub: identity.sub, email, name: name.success ? name.data : usernameFromEmail(email) },
        timeZone.success ? timeZone.data : 'UTC',
        request,
      );
      return { kind: 'signed-in', session, next: saved.next };
    } catch (error) {
      const code = error instanceof AppError ? INVITE_FAILURES[error.code] : undefined;
      if (code === undefined) throw error;
      logger.info({ event: 'auth.invite_google_refused', reason: code }, 'Google invite refused');
      return fail(code);
    }
  }

  async function signedIn(user: UserRecord, saved: SavedOAuthState, request: AuthRequestContext) {
    const session = await sessions.rotate(request.previousToken, user.id, request.meta);
    return { kind: 'signed-in', session, next: saved.next } satisfies GoogleCallbackResult;
  }

  /** A returning account: a session, or the 2FA challenge when it has 2FA on. */
  async function logIn(
    user: UserRecord,
    saved: SavedOAuthState,
    request: AuthRequestContext,
  ): Promise<GoogleCallbackResult> {
    if (completeSignIn === undefined) return signedIn(user, saved, request);
    const result = await completeSignIn(user, request);
    if (isPendingTwoFactor(result)) {
      return { kind: 'two-factor', challengeToken: result.challengeToken, next: saved.next };
    }
    return { kind: 'signed-in', session: result.session, next: saved.next };
  }

  async function link(
    identity: GoogleIdentity,
    saved: SavedOAuthState,
    auth: AuthContext | undefined,
  ) {
    // The callback must come from the same owner session that started the link.
    if (auth === undefined || auth.userId !== saved.userId) return failed('oauth_state', 'link');
    const user = await users.findById(auth.userId);
    if (user === null) return failed('oauth_state', 'link');
    if (user.googleSub === identity.sub) return { kind: 'linked', next: saved.next } as const;
    if (user.googleSub !== null) return failed('google_already_linked', 'link');
    try {
      await users.setGoogleSub(user.id, identity.sub);
    } catch (error) {
      if (error instanceof UniqueViolationError) return failed('google_already_linked', 'link');
      throw error;
    }
    logger.info({ event: 'auth.google_linked', userId: user.id }, 'Google account linked');
    return { kind: 'linked', next: saved.next } as const;
  }

  /**
   * Phase 8 M3: same signed-in owner, same Google account as linked, and Google says the
   * password was entered just now. Then rotate the session like a login.
   */
  async function reauthenticate(
    identity: GoogleIdentity,
    saved: SavedOAuthState,
    auth: AuthContext | undefined,
    request: AuthRequestContext,
  ): Promise<GoogleCallbackResult> {
    if (auth === undefined || auth.userId !== saved.userId) return failed('oauth_state', 'reauth');
    const user = await users.findById(auth.userId);
    const age =
      identity.authTime === undefined
        ? Number.POSITIVE_INFINITY
        : now().getTime() - identity.authTime;
    let reason: 'account_mismatch' | 'stale_auth_time' | null = null;
    if (user?.googleSub !== identity.sub) reason = 'account_mismatch';
    else if (age > GOOGLE_REAUTH_MAX_AGE_MS) reason = 'stale_auth_time';
    if (user === null || reason !== null) {
      logger.info(
        { event: 'auth.reauth.failure', userId: auth.userId, method: 'google', reason },
        'Google re-authentication failed',
      );
      return failed('reauth_failed', 'reauth');
    }
    logger.info(
      { event: 'auth.reauth.success', userId: user.id, method: 'google' },
      'Re-authenticated with Google',
    );
    return signedIn(user, saved, request);
  }

  async function verify(callbackUrl: URL, state: string, saved: SavedOAuthState) {
    try {
      return await requireGoogle().completeAuthorization(callbackUrl, { ...saved, state });
    } catch (error) {
      if (!(error instanceof GoogleIdentityError)) throw error;
      logger.warn({ err: error, intent: saved.intent }, 'Google sign-in rejected');
      return error.code === 'email_unverified' ? 'email_unverified' : 'oauth_failed';
    }
  }

  return {
    enabled: google !== undefined,

    async start({
      intent,
      next,
      timeZone,
      auth,
      inviteToken,
    }: GoogleStartInput): Promise<{ url: URL; state: string }> {
      const client = requireGoogle();
      const forOwner = intent === 'link' || intent === 'reauth';
      if (forOwner && auth === undefined) throw new UnauthorizedError();
      if (intent === 'invite' && (inviteToken === undefined || inviteToken === '')) {
        throw new ValidationError('The invite token is missing');
      }
      const request = await client.createAuthorizationRequest({ reauth: intent === 'reauth' });
      await states.save(request.state, {
        codeVerifier: request.codeVerifier,
        nonce: request.nonce,
        intent,
        next: safeNext(next),
        ...(forOwner && auth !== undefined ? { userId: auth.userId } : {}),
        ...(timeZone === undefined ? {} : { timeZone }),
        ...(intent === 'invite' && inviteToken !== undefined ? { inviteToken } : {}),
      });
      return { url: request.url, state: request.state };
    },

    async callback(input: GoogleCallbackInput): Promise<GoogleCallbackResult> {
      requireGoogle();
      // Burn the state first, whatever happens next: it is single use.
      const { state } = input;
      // Checked before touching the store: a browser without the cookie cannot burn a real flow.
      if (state === undefined || input.cookieState !== state) return failed('oauth_state');
      const saved = await states.take(state);
      if (saved === null) return failed('oauth_state');
      if (input.providerError !== undefined) return failed('oauth_denied', saved.intent);

      const identity = await verify(input.callbackUrl, state, saved);
      if (typeof identity === 'string') return failed(identity, saved.intent);

      if (saved.intent === 'signup') return signUp(identity, saved, input.request);
      if (saved.intent === 'link') return link(identity, saved, input.auth);
      if (saved.intent === 'reauth') {
        return reauthenticate(identity, saved, input.auth, input.request);
      }
      if (saved.intent === 'invite')
        return joinByInvite(identity, saved, input.auth, input.request);

      const user = await users.findByGoogleSub(identity.sub);
      // Phase 13: a removed co-host can never sign in again.
      if (user?.deactivatedAt !== null) return failed('google_not_linked', 'login');
      logger.info({ event: 'auth.login_google', userId: user.id }, 'Logged in with Google');
      return logIn(user, saved, input.request);
    },

    /** Refused without a password: the owner would have no way left to sign in. */
    async unlink(auth: AuthContext): Promise<UserRecord> {
      const user = await users.findById(auth.userId);
      if (user === null) throw new UnauthorizedError();
      if (user.googleSub === null) {
        throw new AppError(ErrorCode.GOOGLE_NOT_LINKED, 400, 'No Google account is linked');
      }
      if (user.passwordHash === null) {
        throw new AppError(
          ErrorCode.PASSWORD_REQUIRED,
          400,
          'Set a password before unlinking Google, or you could not sign in',
        );
      }
      const updated = await users.setGoogleSub(user.id, null);
      logger.info({ event: 'auth.google_unlinked', userId: user.id }, 'Google account unlinked');
      return updated;
    },
  };
}

export type GoogleAuthService = ReturnType<typeof createGoogleAuthService>;
