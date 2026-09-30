import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import { z } from 'zod';

import type { EpochMs } from '@scheduler/scheduling';

import {
  ProviderNotConfiguredError,
  ProviderReauthRequiredError,
  ProviderRequestError,
  ProviderUnavailableError,
} from '../errors';

export const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

/** Decision D4: identity plus the three narrowest calendar scopes we need. */
export const GOOGLE_CALENDAR_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
] as const;

/** The scopes that must all be granted (identity is implied by the id token). */
export const REQUIRED_CALENDAR_SCOPES = GOOGLE_CALENDAR_SCOPES.filter((scope) =>
  scope.startsWith('https://'),
);

/** Per request to Google's OAuth endpoints (token exchange, refresh, revoke). */
export const OAUTH_HTTP_TIMEOUT_MS = 10_000;

export interface OAuthTokenSet {
  accessToken: string;
  /** Only on the first consent, on `prompt=consent`, or when Google rotates it. */
  refreshToken: string | null;
  expiresAt: EpochMs;
  scopes: string[];
  idToken: string | null;
}

export interface GoogleAccountIdentity {
  sub: string;
  email: string;
}

export interface GoogleOAuthClient {
  authorizeUrl(params: {
    state: string;
    codeChallenge: string;
    loginHint?: string | undefined;
  }): string;
  exchangeCode(params: { code: string; codeVerifier: string }): Promise<OAuthTokenSet>;
  /** @throws ProviderReauthRequiredError when Google answers `invalid_grant` */
  refresh(refreshToken: string): Promise<OAuthTokenSet>;
  /** Best effort; the caller logs failures. */
  revoke(token: string): Promise<void>;
  /** Checks signature, issuer, audience, expiry and a verified email. */
  verifyIdToken(idToken: string): Promise<GoogleAccountIdentity>;
}

export interface GoogleOAuthClientOptions {
  clientId: string;
  clientSecret: string;
  /** Needed to connect; the worker only refreshes and revokes, and leaves it out. */
  redirectUri?: string | undefined;
  now: () => EpochMs;
  /** Tests pass a local key set; production fetches Google's (cached per Cache-Control). */
  jwks?: JWTVerifyGetKey;
  fetch?: typeof fetch;
}

const tokenResponseSchema = z.object({
  access_token: z.string(),
  refresh_token: z.string().optional(),
  expires_in: z.number(),
  scope: z.string().default(''),
  id_token: z.string().optional(),
});

const tokenErrorSchema = z.object({ error: z.string() });

export class IdTokenError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'IdTokenError';
  }
}

export function createGoogleOAuthClient(options: GoogleOAuthClientOptions): GoogleOAuthClient {
  const { clientId, clientSecret, now } = options;
  const redirectUri = () => {
    if (options.redirectUri === undefined)
      throw new Error('This Google OAuth client has no redirect URI');
    return options.redirectUri;
  };
  const doFetch: typeof fetch = (input, init) => (options.fetch ?? globalThis.fetch)(input, init);
  const jwks = options.jwks ?? createRemoteJWKSet(new URL(GOOGLE_JWKS_URL));

  async function tokenRequest(form: Record<string, string>): Promise<OAuthTokenSet> {
    let response: Response;
    try {
      response = await doFetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...form }),
        signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
      });
    } catch (error) {
      throw new ProviderUnavailableError({ cause: error });
    }
    const json: unknown = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status >= 500) throw new ProviderUnavailableError();
      if (tokenErrorSchema.safeParse(json).data?.error === 'invalid_grant')
        throw new ProviderReauthRequiredError();
      throw new ProviderRequestError(response.status);
    }
    const parsed = tokenResponseSchema.safeParse(json);
    if (!parsed.success) throw new ProviderRequestError(response.status);
    const token = parsed.data;
    return {
      accessToken: token.access_token,
      refreshToken: token.refresh_token ?? null,
      expiresAt: now() + token.expires_in * 1000,
      scopes: token.scope.split(' ').filter(Boolean),
      idToken: token.id_token ?? null,
    };
  }

  return {
    authorizeUrl({ state, codeChallenge, loginHint }) {
      const url = new URL(GOOGLE_AUTHORIZE_URL);
      const params: Record<string, string> = {
        client_id: clientId,
        redirect_uri: redirectUri(),
        response_type: 'code',
        scope: GOOGLE_CALENDAR_SCOPES.join(' '),
        access_type: 'offline',
        include_granted_scopes: 'true',
        // Always ask again: Google only returns a refresh token on consent.
        prompt: 'consent',
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        ...(loginHint === undefined ? {} : { login_hint: loginHint }),
      };
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      return url.toString();
    },

    exchangeCode: ({ code, codeVerifier }) =>
      tokenRequest({
        grant_type: 'authorization_code',
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirectUri(),
      }),

    refresh: (refreshToken) =>
      tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken }),

    async revoke(token) {
      const response = await doFetch(
        `${GOOGLE_REVOKE_URL}?${new URLSearchParams({ token }).toString()}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          signal: AbortSignal.timeout(OAUTH_HTTP_TIMEOUT_MS),
        },
      );
      // 400 invalid_token: already revoked, which is what we wanted.
      if (!response.ok && response.status !== 400) throw new ProviderRequestError(response.status);
    },

    async verifyIdToken(idToken) {
      try {
        const { payload } = await jwtVerify(idToken, jwks, {
          issuer: GOOGLE_ISSUERS,
          audience: clientId,
          // jose takes a Date; the instant still comes from the injected clock.
          // eslint-disable-next-line no-restricted-syntax
          currentDate: new Date(now()),
        });
        const claims = z
          .object({ sub: z.string(), email: z.email(), email_verified: z.boolean() })
          .parse(payload);
        if (!claims.email_verified) throw new IdTokenError('The Google email is not verified');
        return { sub: claims.sub, email: claims.email.toLowerCase() };
      } catch (error) {
        if (error instanceof IdTokenError) throw error;
        throw new IdTokenError('The Google id token is invalid', { cause: error });
      }
    },
  };
}

/** Stand-in when credentials are missing: refreshing fails without blaming the connection. */
export const unconfiguredOAuth = (): Pick<GoogleOAuthClient, 'refresh'> => ({
  refresh: () => Promise.reject(new ProviderNotConfiguredError()),
});
