import type { Redis } from 'ioredis';

import { createRedisLock } from '@scheduler/cache';
import {
  createFakeCalendarProvider,
  createFakeOAuthClient,
  createGoogleCalendarProvider,
  createGoogleOAuthClient,
  createTokenManager,
  unconfiguredOAuth,
} from '@scheduler/integrations';
import type {
  CalendarProvider,
  ConnectionTokenStore,
  FakeCalendarProvider,
  GoogleOAuthClient,
  TokenCrypto,
  TokenManager,
} from '@scheduler/integrations';
import type { ApiEnv } from '@scheduler/shared/env';

import type { Clock } from '../../lib/clock';

export interface CalendarBackend {
  provider: CalendarProvider;
  /** Undefined when Google Calendar is not configured (no client or callback URL). */
  oauth: GoogleOAuthClient | undefined;
  tokens: TokenManager;
  /** Set with `CALENDAR_PROVIDER=fake` (dev/E2E), for the seed endpoints. */
  fake: FakeCalendarProvider | undefined;
}

type CalendarEnv = Pick<
  ApiEnv,
  | 'CALENDAR_PROVIDER'
  | 'GOOGLE_CLIENT_ID'
  | 'GOOGLE_CLIENT_SECRET'
  | 'GOOGLE_OAUTH_REDIRECT_URI'
  | 'API_PUBLIC_URL'
>;

export interface CalendarBackendDeps {
  env: CalendarEnv;
  redis: Redis;
  clock: Clock;
  cipher: TokenCrypto;
  tokenStore: ConnectionTokenStore;
  /** Test overrides. */
  provider?: CalendarProvider | undefined;
  oauth?: GoogleOAuthClient | undefined;
}

const callbackUrl = (env: CalendarEnv) =>
  env.GOOGLE_OAUTH_REDIRECT_URI ??
  new URL('/api/v1/integrations/google/callback', env.API_PUBLIC_URL).toString();

function googleOAuth(env: CalendarEnv, clock: Clock): GoogleOAuthClient | undefined {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_OAUTH_REDIRECT_URI } = env;
  if (GOOGLE_CLIENT_ID === undefined || GOOGLE_CLIENT_SECRET === undefined) return undefined;
  if (GOOGLE_OAUTH_REDIRECT_URI === undefined) return undefined;
  return createGoogleOAuthClient({
    clientId: GOOGLE_CLIENT_ID,
    clientSecret: GOOGLE_CLIENT_SECRET,
    redirectUri: GOOGLE_OAUTH_REDIRECT_URI,
    now: clock.now,
  });
}

/** Google, or the in-Redis fake (never in production: the env schema refuses it). */
export function createCalendarBackend(deps: CalendarBackendDeps): CalendarBackend {
  const { env, redis, clock } = deps;
  const fake =
    env.CALENDAR_PROVIDER === 'fake' ? createFakeCalendarProvider(redis, clock.now) : undefined;
  const oauth =
    deps.oauth ??
    (fake === undefined
      ? googleOAuth(env, clock)
      : createFakeOAuthClient({ redirectUri: callbackUrl(env), now: clock.now }));
  const provider = deps.provider ?? fake ?? createGoogleCalendarProvider();
  const tokens = createTokenManager({
    store: deps.tokenStore,
    cipher: deps.cipher,
    // Not configured (credentials or redirect URI missing): a setup problem, so connections keep
    // their status instead of being marked NEEDS_RECONNECT.
    oauth: oauth ?? unconfiguredOAuth(),
    lock: createRedisLock(redis),
    now: clock.now,
  });
  return { provider, oauth, tokens, fake };
}
