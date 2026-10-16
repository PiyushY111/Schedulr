import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startFakeOidcIssuer } from '@scheduler/testing/oidc';
import type { FakeOidcIssuer } from '@scheduler/testing/oidc';

import { createGoogleIdentityClient, GoogleIdentityError } from '../client';

const REDIRECT_URI = 'http://localhost:3100/api/v1/auth/google/callback';

let idp: FakeOidcIssuer;
let client: ReturnType<typeof createGoogleIdentityClient>;

beforeAll(async () => {
  idp = await startFakeOidcIssuer();
  client = createGoogleIdentityClient({
    clientId: idp.clientId,
    clientSecret: idp.clientSecret,
    redirectUri: REDIRECT_URI,
    issuer: idp.issuer,
    allowInsecureIssuer: true,
  });
});

afterAll(async () => {
  await idp.stop();
});

/** Simulates the browser's round trip through the consent screen back to our callback. */
function callbackFor(url: URL, claims = {}): URL {
  const { code, state } = idp.approve(url, claims);
  const callback = new URL(REDIRECT_URI);
  callback.searchParams.set('code', code);
  callback.searchParams.set('state', state);
  return callback;
}

describe('createAuthorizationRequest', () => {
  it('builds an identity-only, PKCE S256 authorization URL with state and nonce', async () => {
    const request = await client.createAuthorizationRequest();
    const params = request.url.searchParams;

    expect(request.url.origin + request.url.pathname).toBe(`${idp.issuer}/authorize`);
    expect(params.get('scope')).toBe('openid email profile');
    expect(params.get('response_type')).toBe('code');
    expect(params.get('code_challenge_method')).toBe('S256');
    expect(params.get('code_challenge')).not.toBe(request.codeVerifier);
    expect(params.get('state')).toBe(request.state);
    expect(params.get('nonce')).toBe(request.nonce);
    expect(params.get('prompt')).toBe('select_account');
    expect(params.get('access_type')).toBe('online');
    expect(params.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(request.state).not.toBe(request.nonce);
  });
});

describe('re-authentication requests (Phase 8 M3)', () => {
  it('forces a fresh Google sign-in: prompt=login and max_age=0', async () => {
    const request = await client.createAuthorizationRequest({ reauth: true });
    const params = request.url.searchParams;

    expect(params.get('prompt')).toBe('login');
    expect(params.get('max_age')).toBe('0');
  });

  it('returns auth_time (ms) so the API can check the sign-in really just happened', async () => {
    const request = await client.createAuthorizationRequest({ reauth: true });
    const authTime = Math.floor(Date.now() / 1000) - 30;

    const identity = await client.completeAuthorization(
      callbackFor(request.url, { auth_time: authTime }),
      request,
    );

    expect(identity.authTime).toBe(authTime * 1000);
  });
});

describe('completeAuthorization', () => {
  it('returns the verified Google identity', async () => {
    const request = await client.createAuthorizationRequest();

    const identity = await client.completeAuthorization(callbackFor(request.url), request);

    expect(identity).toEqual({
      sub: 'google-sub-1',
      email: 'jane@gmail.com',
      emailVerified: true,
      name: 'Jane Google',
    });
  });

  it.each([
    ['a wrong nonce', { nonce: 'someone-elses-nonce' }],
    ['a wrong audience', { aud: 'another-client' }],
    ['a wrong issuer', { iss: 'https://evil.example' }],
    ['an expired token', { exp: Math.floor(Date.now() / 1000) - 3_600 }],
  ])('rejects an ID token with %s', async (_label, claims) => {
    const request = await client.createAuthorizationRequest();

    const error = await client
      .completeAuthorization(callbackFor(request.url, claims), request)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GoogleIdentityError);
    expect((error as GoogleIdentityError).code).toBe('provider_error');
  });

  it('leaves name undefined when Google sends none', async () => {
    const request = await client.createAuthorizationRequest();

    const identity = await client.completeAuthorization(
      callbackFor(request.url, { name: undefined }),
      request,
    );

    expect(identity.name).toBeUndefined();
  });

  it('rejects an ID token without an email', async () => {
    const request = await client.createAuthorizationRequest();

    const error = await client
      .completeAuthorization(callbackFor(request.url, { email: undefined }), request)
      .catch((caught: unknown) => caught);

    expect((error as GoogleIdentityError).code).toBe('provider_error');
  });

  it('rejects an unverified Google email', async () => {
    const request = await client.createAuthorizationRequest();

    const error = await client
      .completeAuthorization(callbackFor(request.url, { email_verified: false }), request)
      .catch((caught: unknown) => caught);

    expect((error as GoogleIdentityError).code).toBe('email_unverified');
  });

  it('rejects a callback whose state does not match', async () => {
    const request = await client.createAuthorizationRequest();
    const other = await client.createAuthorizationRequest();

    const error = await client
      .completeAuthorization(callbackFor(request.url), other)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GoogleIdentityError);
  });

  it('rejects a replayed code (PKCE verifier from another request)', async () => {
    const request = await client.createAuthorizationRequest();
    const other = await client.createAuthorizationRequest();

    const error = await client
      .completeAuthorization(callbackFor(request.url), {
        ...request,
        codeVerifier: other.codeVerifier,
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GoogleIdentityError);
  });

  it('backs off after a failed discovery instead of retrying on every request', async () => {
    const offline = createGoogleIdentityClient({
      clientId: 'x',
      clientSecret: 'y',
      redirectUri: REDIRECT_URI,
      issuer: 'http://127.0.0.1:1',
      allowInsecureIssuer: true,
    });
    await offline.createAuthorizationRequest().catch(() => undefined);

    const started = performance.now();
    const error = await offline.createAuthorizationRequest().catch((caught: unknown) => caught);

    expect((error as GoogleIdentityError).code).toBe('provider_error');
    expect(performance.now() - started).toBeLessThan(5);
  });

  it('reports an unreachable provider as a provider_error', async () => {
    const offline = createGoogleIdentityClient({
      clientId: 'x',
      clientSecret: 'y',
      redirectUri: REDIRECT_URI,
      issuer: 'http://127.0.0.1:1',
      allowInsecureIssuer: true,
    });

    const error = await offline.createAuthorizationRequest().catch((caught: unknown) => caught);

    expect((error as GoogleIdentityError).code).toBe('provider_error');
  });
});
