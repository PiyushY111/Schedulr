import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import { http, HttpResponse } from 'msw';
import type { HttpHandler } from 'msw';

import {
  GOOGLE_CALENDAR_SCOPES,
  GOOGLE_REVOKE_URL,
  GOOGLE_TOKEN_URL,
} from '../google-oauth/oauth-client';

export interface OAuthMockState {
  /** Form bodies posted to the token endpoint, in order. */
  tokenRequests: Record<string, string>[];
  revoked: string[];
  /** What the code exchange grants (default: every calendar scope). */
  grantedScopes: string[];
  /** The Google account the id token names. */
  account: { sub: string; email: string; emailVerified: boolean };
  /** The next refreshes answer `invalid_grant`. */
  revokedRefreshTokens: Set<string>;
  expiresInSec: number;
  /** Counter used in minted token values (`ya29.test-<n>`). */
  minted: number;
  /** Sends a rotated refresh token on refresh. */
  rotateRefreshToken: boolean;
}

export interface GoogleOAuthMock {
  state: OAuthMockState;
  jwks: JWTVerifyGetKey;
  handlers: HttpHandler[];
  signIdToken(claims?: Record<string, unknown>): Promise<string>;
}

/**
 * Google's token and revoke endpoints plus a signing key for id tokens. Pass `jwks` to
 * `createGoogleOAuthClient` so verification uses the local key instead of Google's.
 */
export async function createGoogleOAuthMock({
  clientId,
  now,
}: {
  clientId: string;
  /** The test's clock (id tokens are issued and checked against it). */
  now: () => number;
}): Promise<GoogleOAuthMock> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256' };
  const jwks = createLocalJWKSet({ keys: [jwk] });

  const state: OAuthMockState = {
    tokenRequests: [],
    revoked: [],
    grantedScopes: [...GOOGLE_CALENDAR_SCOPES],
    account: { sub: 'google-sub-1', email: 'jane@gmail.com', emailVerified: true },
    revokedRefreshTokens: new Set(),
    expiresInSec: 3600,
    minted: 0,
    rotateRefreshToken: false,
  };

  const signIdToken = ({ aud, ...claims }: Record<string, unknown> = {}) => {
    const seconds = Math.floor(now() / 1000);
    return new SignJWT({
      email: state.account.email,
      email_verified: state.account.emailVerified,
      ...claims,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://accounts.google.com')
      .setAudience(typeof aud === 'string' ? aud : clientId)
      .setSubject(state.account.sub)
      .setIssuedAt(seconds)
      .setExpirationTime(seconds + 3600)
      .sign(privateKey);
  };

  const handlers = [
    http.post(GOOGLE_TOKEN_URL, async ({ request }) => {
      const form = Object.fromEntries(new URLSearchParams(await request.text()));
      state.tokenRequests.push(form);
      state.minted += 1;
      const access = `ya29.test-${String(state.minted)}`;
      if (form.grant_type === 'refresh_token') {
        if (state.revokedRefreshTokens.has(form.refresh_token ?? '')) {
          return HttpResponse.json(
            { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' },
            { status: 400 },
          );
        }
        return HttpResponse.json({
          access_token: access,
          expires_in: state.expiresInSec,
          scope: state.grantedScopes.join(' '),
          ...(state.rotateRefreshToken
            ? { refresh_token: `1//rotated-${String(state.minted)}` }
            : {}),
        });
      }
      if (form.code === 'bad-code')
        return HttpResponse.json({ error: 'invalid_grant' }, { status: 400 });
      return HttpResponse.json({
        access_token: access,
        refresh_token: `1//refresh-${String(state.minted)}`,
        expires_in: state.expiresInSec,
        scope: state.grantedScopes.join(' '),
        id_token: await signIdToken(),
      });
    }),
    http.post(GOOGLE_REVOKE_URL, ({ request }) => {
      state.revoked.push(new URL(request.url).searchParams.get('token') ?? '');
      return new HttpResponse(null, { status: 200 });
    }),
  ];

  return { state, jwks, handlers, signIdToken };
}
