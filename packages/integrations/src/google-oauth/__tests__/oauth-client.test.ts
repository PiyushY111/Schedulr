import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  ProviderReauthRequiredError,
  ProviderRequestError,
  ProviderUnavailableError,
} from '../../errors';
import { createGoogleOAuthMock } from '../../testing/msw-google-oauth';
import type { GoogleOAuthMock } from '../../testing/msw-google-oauth';
import { createGoogleOAuthClient, GOOGLE_TOKEN_URL, IdTokenError } from '../oauth-client';
import { challengeS256, createState, createVerifier } from '../pkce';

const NOW = Date.UTC(2026, 9, 5, 12);
const CLIENT_ID = 'client-123.apps.googleusercontent.com';
const server = setupServer();
let mock: GoogleOAuthMock;

beforeAll(async () => {
  mock = await createGoogleOAuthMock({ clientId: CLIENT_ID, now: () => NOW });
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  server.resetHandlers();
});
afterAll(() => {
  server.close();
});

const client = () =>
  createGoogleOAuthClient({
    clientId: CLIENT_ID,
    clientSecret: 'secret',
    redirectUri: 'http://localhost:3100/api/v1/integrations/google/callback',
    now: () => NOW,
    jwks: mock.jwks,
  });

describe('PKCE', () => {
  it('makes a 43-character verifier and its S256 challenge (RFC 7636 example)', () => {
    expect(createVerifier()).toMatch(/^[\w-]{43}$/);
    expect(createState()).not.toBe(createState());
    expect(challengeS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });
});

describe('authorizeUrl', () => {
  it('asks for offline access, incremental consent and the calendar scopes with PKCE', () => {
    const url = new URL(
      client().authorizeUrl({ state: 's', codeChallenge: 'c', loginHint: 'jane@gmail.com' }),
    );

    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: CLIENT_ID,
      redirect_uri: 'http://localhost:3100/api/v1/integrations/google/callback',
      response_type: 'code',
      scope:
        'openid email https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.freebusy',
      access_type: 'offline',
      include_granted_scopes: 'true',
      prompt: 'consent',
      state: 's',
      code_challenge: 'c',
      code_challenge_method: 'S256',
      login_hint: 'jane@gmail.com',
    });
  });
});

describe('token endpoint', () => {
  it('exchanges a code with the verifier and reads the grant', async () => {
    server.use(...mock.handlers);

    const tokens = await client().exchangeCode({ code: 'good', codeVerifier: 'v' });

    expect(mock.state.tokenRequests.at(-1)).toMatchObject({
      grant_type: 'authorization_code',
      code: 'good',
      code_verifier: 'v',
      client_secret: 'secret',
    });
    expect(tokens).toMatchObject({
      refreshToken: expect.stringMatching(/^1\/\//),
      expiresAt: NOW + 3_600_000,
    });
    expect(tokens.scopes).toContain('https://www.googleapis.com/auth/calendar.events');
    expect(await client().verifyIdToken(tokens.idToken ?? '')).toEqual({
      sub: 'google-sub-1',
      email: 'jane@gmail.com',
    });
  });

  it('maps invalid_grant to reauth, other 4xx to a request error, 5xx to unavailable', async () => {
    server.use(...mock.handlers);
    mock.state.revokedRefreshTokens.add('1//gone');
    await expect(client().refresh('1//gone')).rejects.toBeInstanceOf(ProviderReauthRequiredError);

    server.use(
      http.post(GOOGLE_TOKEN_URL, () =>
        HttpResponse.json({ error: 'invalid_client' }, { status: 401 }),
      ),
    );
    await expect(client().refresh('x')).rejects.toBeInstanceOf(ProviderRequestError);

    server.use(http.post(GOOGLE_TOKEN_URL, () => new HttpResponse(null, { status: 503 })));
    await expect(client().refresh('x')).rejects.toBeInstanceOf(ProviderUnavailableError);

    server.use(http.post(GOOGLE_TOKEN_URL, () => HttpResponse.error()));
    await expect(client().refresh('x')).rejects.toBeInstanceOf(ProviderUnavailableError);

    server.use(http.post(GOOGLE_TOKEN_URL, () => HttpResponse.json({ nope: true })));
    await expect(client().refresh('x')).rejects.toBeInstanceOf(ProviderRequestError);
  });

  it('revokes, treating an already revoked token as done', async () => {
    server.use(...mock.handlers);
    await client().revoke('1//abc');
    expect(mock.state.revoked).toContain('1//abc');

    server.use(
      http.post(
        'https://oauth2.googleapis.com/revoke',
        () => new HttpResponse(null, { status: 400 }),
      ),
    );
    await expect(client().revoke('1//abc')).resolves.toBeUndefined();
    server.use(
      http.post(
        'https://oauth2.googleapis.com/revoke',
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    await expect(client().revoke('1//abc')).rejects.toBeInstanceOf(ProviderRequestError);
  });
});

describe('verifyIdToken', () => {
  it.each([
    ['another audience', { aud: 'someone-else' }],
    ['an unverified email', { email_verified: false }],
  ])('rejects %s', async (_label, claims) => {
    const token = await mock.signIdToken(claims);

    await expect(client().verifyIdToken(token)).rejects.toBeInstanceOf(IdTokenError);
  });

  it('rejects garbage', async () => {
    await expect(client().verifyIdToken('not-a-jwt')).rejects.toBeInstanceOf(IdTokenError);
  });
});

describe('without a redirect URI (worker: refresh only)', () => {
  it('refuses to start a connect', () => {
    const refresher = createGoogleOAuthClient({
      clientId: CLIENT_ID,
      clientSecret: 's',
      now: () => NOW,
      jwks: mock.jwks,
    });

    expect(() => refresher.authorizeUrl({ state: 's', codeChallenge: 'c' })).toThrow(
      /redirect URI/,
    );
  });
});
