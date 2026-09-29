import { createGoogleIdentityClient } from '@scheduler/integrations';
import type { GoogleIdentityClient } from '@scheduler/integrations';

import type { AppDeps } from './app-deps';
import { createBackgroundTasks } from './lib/background';
import type { BackgroundTasks } from './lib/background';
import { isSecureCookieEnv } from './lib/cookies';
import { createPasswordHasher } from './lib/password';
import { createCsrf, resolveCsrfSecret } from './middleware/csrf';
import type { Csrf } from './middleware/csrf';
import { createRateLimiter, RATE_LIMITS } from './middleware/rate-limit';
import type { RateLimiterRedis } from './middleware/rate-limit';
import type { AccountService } from './modules/account/account.service';
import { createAccountService } from './modules/account/account.service';
import { createAuthEmails } from './modules/auth/auth-emails';
import type { AuthLimiters } from './modules/auth/auth.routes';
import { createAuthService } from './modules/auth/auth.service';
import type { AuthService } from './modules/auth/auth.service';
import { createEmailVerificationService } from './modules/auth/email-verification.service';
import type { EmailVerificationService } from './modules/auth/email-verification.service';
import { createGoogleAuthService } from './modules/auth/google/google-auth.service';
import type { GoogleAuthService } from './modules/auth/google/google-auth.service';
import { createOAuthStateStore } from './modules/auth/google/oauth-state.store';
import { createLockout } from './modules/auth/lockout';
import { createPasswordResetService } from './modules/auth/password-reset.service';
import type { PasswordResetService } from './modules/auth/password-reset.service';
import { createUserRepository } from './modules/auth/user.repository';
import { createProfileRepository } from './modules/profile/profile.repository';
import type { ProfileService } from './modules/profile/profile.service';
import { createProfileService } from './modules/profile/profile.service';
import type { PublicProfileService } from './modules/public-profile/public-profile.service';
import { createPublicProfileService } from './modules/public-profile/public-profile.service';
import { createSessionCache } from './modules/sessions/session.cache';
import { createSessionRepository } from './modules/sessions/session.repository';
import { createSessionService } from './modules/sessions/session.service';
import type { SessionService } from './modules/sessions/session.service';
import { createVerificationTokenRepository } from './modules/verification/verification-token.repository';
import { createVerificationService } from './modules/verification/verification.service';

/** Request-independent services shared by middleware and feature routers. */
export interface AppServices {
  sessions: SessionService;
  csrf: Csrf;
  auth: AuthService;
  emailVerification: EmailVerificationService;
  passwordReset: PasswordResetService;
  google: GoogleAuthService;
  account: AccountService;
  profile: ProfileService;
  publicProfile: PublicProfileService;
  usernameCheckLimiter: RateLimiterRedis;
  background: BackgroundTasks;
  limiters: AuthLimiters;
  googleStartLimiter: RateLimiterRedis;
}

/** Google sign-in is off unless both credentials are set (env schema enforces the pair). */
function googleIdentityFrom(deps: AppDeps): GoogleIdentityClient | undefined {
  if (deps.googleIdentity !== undefined) return deps.googleIdentity;
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI } = deps.env;
  if (GOOGLE_CLIENT_ID === undefined || GOOGLE_CLIENT_SECRET === undefined) return undefined;
  if (GOOGLE_REDIRECT_URI === undefined) return undefined;
  return createGoogleIdentityClient({
    clientId: GOOGLE_CLIENT_ID,
    clientSecret: GOOGLE_CLIENT_SECRET,
    redirectUri: GOOGLE_REDIRECT_URI,
  });
}

export function buildServices(deps: AppDeps): AppServices {
  const { env, logger, prisma, redis } = deps;
  const background = deps.background ?? createBackgroundTasks(logger);
  const users = createUserRepository(prisma);
  const sessions = createSessionService({
    repository: createSessionRepository(prisma),
    cache: createSessionCache(redis),
    env,
    logger,
  });
  const hasher = createPasswordHasher({ memoryKib: env.ARGON2_MEMORY_KIB });
  const lockout = createLockout(redis);
  const verification = createVerificationService(createVerificationTokenRepository(prisma));
  const emails = createAuthEmails({
    verification,
    emailQueue: deps.emailQueue,
    webUrl: env.WEB_PUBLIC_URL,
  });

  const google = createGoogleAuthService({
    google: googleIdentityFrom(deps),
    states: createOAuthStateStore(redis),
    users,
    sessions,
    logger,
  });

  const profiles = createProfileRepository(prisma);

  return {
    sessions,
    google,
    account: createAccountService({
      users,
      sessions,
      verification,
      hasher,
      lockout,
      emails,
      logger,
    }),
    profile: createProfileService({ profiles, logger }),
    publicProfile: createPublicProfileService(profiles),
    usernameCheckLimiter: createRateLimiter(redis, RATE_LIMITS.usernameCheckIp),
    background,
    csrf: createCsrf({ secret: resolveCsrfSecret(env), secureCookie: isSecureCookieEnv(env) }),
    auth: createAuthService({
      users,
      sessions,
      hasher,
      lockout,
      logger,
      googleEnabled: google.enabled,
      // Signup succeeds even if the email cannot be queued right now: the owner can resend.
      onOwnerCreated: async (user) => {
        try {
          await emails.sendVerification(user);
        } catch (error) {
          logger.error({ err: error, userId: user.id }, 'Could not queue the verification email');
        }
      },
    }),
    emailVerification: createEmailVerificationService({ users, verification, emails, logger }),
    passwordReset: createPasswordResetService({
      users,
      verification,
      sessions,
      hasher,
      lockout,
      emails,
      logger,
    }),
    googleStartLimiter: createRateLimiter(redis, RATE_LIMITS.googleStartIp),
    limiters: {
      signupIp: createRateLimiter(redis, RATE_LIMITS.signupIp),
      loginIp: createRateLimiter(redis, RATE_LIMITS.loginIp),
      verifyResendUser: createRateLimiter(redis, RATE_LIMITS.verifyResendUser),
      forgotEmail: createRateLimiter(redis, RATE_LIMITS.forgotEmail),
      forgotIp: createRateLimiter(redis, RATE_LIMITS.forgotIp),
      tokenIp: createRateLimiter(redis, RATE_LIMITS.tokenIp),
    },
  };
}
