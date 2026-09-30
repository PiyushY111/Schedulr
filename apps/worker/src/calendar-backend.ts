import type { Redis } from 'ioredis';

import { createRedisLock } from '@scheduler/cache';
import {
  createFakeCalendarProvider,
  createFakeOAuthClient,
  createGoogleCalendarProvider,
  createGoogleOAuthClient,
  createTokenManager,
  ProviderReauthRequiredError,
} from '@scheduler/integrations';
import type {
  CalendarProvider,
  ConnectionTokenStore,
  GoogleOAuthClient,
  TokenCrypto,
  TokenManager,
} from '@scheduler/integrations';
import type { WorkerEnv } from '@scheduler/shared/env';

import type { Clock } from './lib/clock';

export interface WorkerCalendarBackend {
  provider: CalendarProvider;
  oauth: Pick<GoogleOAuthClient, 'refresh'>;
  tokens: TokenManager;
}

type Env = Pick<WorkerEnv, 'CALENDAR_PROVIDER' | 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET'>;

/** The worker only refreshes tokens (no connect flow), so it needs no redirect URI. */
function oauthFor(env: Env, clock: Clock): Pick<GoogleOAuthClient, 'refresh'> {
  if (env.CALENDAR_PROVIDER === 'fake')
    return createFakeOAuthClient({ redirectUri: 'http://localhost/unused', now: clock.now });
  if (env.GOOGLE_CLIENT_ID === undefined || env.GOOGLE_CLIENT_SECRET === undefined) {
    // Nothing can be connected without credentials; refreshing would only fail.
    return { refresh: () => Promise.reject(new ProviderReauthRequiredError()) };
  }
  return createGoogleOAuthClient({
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    now: clock.now,
  });
}

export function createWorkerCalendarBackend(deps: {
  env: Env;
  redis: Redis;
  clock: Clock;
  cipher: TokenCrypto;
  tokenStore: ConnectionTokenStore;
  provider?: CalendarProvider | undefined;
  oauth?: Pick<GoogleOAuthClient, 'refresh'> | undefined;
}): WorkerCalendarBackend {
  const { env, redis, clock } = deps;
  const provider =
    deps.provider ??
    (env.CALENDAR_PROVIDER === 'fake'
      ? createFakeCalendarProvider(redis)
      : createGoogleCalendarProvider());
  const oauth = deps.oauth ?? oauthFor(env, clock);
  const tokens = createTokenManager({
    store: deps.tokenStore,
    cipher: deps.cipher,
    oauth,
    lock: createRedisLock(redis),
    now: clock.now,
  });
  return { provider, oauth, tokens };
}
