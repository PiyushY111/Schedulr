import { randomUUID } from 'node:crypto';

import type { EpochMs } from '@scheduler/scheduling';

import { GOOGLE_CALENDAR_SCOPES } from '../google-oauth/oauth-client';
import type { GoogleOAuthClient } from '../google-oauth/oauth-client';

import { FAKE_PRIMARY_CALENDAR } from './fake-calendar-provider';

const HOUR_MS = 3_600_000;
export const FAKE_ACCOUNT = { sub: 'fake-google-account', email: FAKE_PRIMARY_CALENDAR.externalId };

/**
 * `CALENDAR_PROVIDER=fake`: "Connect" sends the browser straight back to our callback with a
 * made-up code, which exchanges for made-up tokens. Same code path as Google, no Google.
 */
export function createFakeOAuthClient({
  redirectUri,
  now,
}: {
  redirectUri: string;
  now: () => EpochMs;
}): GoogleOAuthClient {
  const tokens = () => ({
    accessToken: `fake-access-${randomUUID()}`,
    refreshToken: `fake-refresh-${randomUUID()}`,
    expiresAt: now() + HOUR_MS,
    scopes: [...GOOGLE_CALENDAR_SCOPES],
    idToken: 'fake-id-token',
  });
  return {
    authorizeUrl({ state }) {
      const url = new URL(redirectUri);
      url.searchParams.set('code', 'fake-code');
      url.searchParams.set('state', state);
      return url.toString();
    },
    exchangeCode: () => Promise.resolve(tokens()),
    refresh: () => Promise.resolve({ ...tokens(), refreshToken: null }),
    revoke: () => Promise.resolve(),
    verifyIdToken: () => Promise.resolve(FAKE_ACCOUNT),
  };
}
