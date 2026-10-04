import * as oidc from 'openid-client';

const GOOGLE_ISSUER = 'https://accounts.google.com';
/** Identity only. Calendar scopes arrive in Phase 5 through incremental authorization. */
const SCOPES = 'openid email profile';
const REQUEST_TIMEOUT_SEC = 10;
/** After a failed discovery, fail fast for a while instead of waiting on Google every request. */
const DISCOVERY_BACKOFF_MS = 30_000;

export interface GoogleIdentityOptions {
  clientId: string;
  clientSecret: string;
  /** Must match the URI registered in the Google Cloud console. */
  redirectUri: string;
  /** Tests point this at a local fake issuer. */
  issuer?: string;
  /** Plain-HTTP issuer (tests only). */
  allowInsecureIssuer?: boolean;
}

/** Everything the callback needs to verify the response; keep it server-side (never in the URL). */
export interface AuthorizationRequest {
  url: URL;
  state: string;
  nonce: string;
  codeVerifier: string;
}

export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | undefined;
  /** The ID token's `auth_time` in epoch ms, when Google sent it (always for re-auth). */
  authTime?: number;
}

export interface AuthorizationOptions {
  /**
   * Phase 8 M3: make Google ask for the password again (`prompt=login`, `max_age=0`) instead of
   * reusing its own session, so `auth_time` proves a fresh sign-in.
   */
  reauth?: boolean;
}

export type GoogleIdentityErrorCode = 'provider_error' | 'email_unverified';

/** Carries only a code: provider messages never reach users or redirects. */
export class GoogleIdentityError extends Error {
  override readonly name = 'GoogleIdentityError';

  constructor(
    readonly code: GoogleIdentityErrorCode,
    options?: ErrorOptions,
  ) {
    super(`Google sign-in failed: ${code}`, options);
  }
}

/**
 * Google sign-in over OpenID Connect (openid-client): authorization code + PKCE S256, with state
 * and nonce. openid-client checks the ID token's iss, aud, exp, iat and nonce.
 */
export function createGoogleIdentityClient(options: GoogleIdentityOptions) {
  let configuration: Promise<oidc.Configuration> | undefined;
  let lastFailureAt = Number.NEGATIVE_INFINITY;

  const discover = () =>
    oidc.discovery(
      new URL(options.issuer ?? GOOGLE_ISSUER),
      options.clientId,
      options.clientSecret,
      undefined,
      {
        timeout: REQUEST_TIMEOUT_SEC,
        // Deprecated-flagged by openid-client to stand out; only the fake issuer in tests uses it.
        // eslint-disable-next-line @typescript-eslint/no-deprecated
        ...(options.allowInsecureIssuer === true ? { execute: [oidc.allowInsecureRequests] } : {}),
      },
    );

  /** Discovery is cached; a failure is not, so the next sign-in retries. */
  async function getConfiguration(): Promise<oidc.Configuration> {
    if (configuration === undefined && Date.now() - lastFailureAt < DISCOVERY_BACKOFF_MS) {
      throw new GoogleIdentityError('provider_error');
    }
    configuration ??= discover();
    try {
      return await configuration;
    } catch (error) {
      configuration = undefined;
      lastFailureAt = Date.now();
      throw new GoogleIdentityError('provider_error', { cause: error });
    }
  }

  return {
    async createAuthorizationRequest({
      reauth = false,
    }: AuthorizationOptions = {}): Promise<AuthorizationRequest> {
      const config = await getConfiguration();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const codeVerifier = oidc.randomPKCECodeVerifier();
      const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri: options.redirectUri,
        scope: SCOPES,
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(codeVerifier),
        code_challenge_method: 'S256',
        prompt: reauth ? 'login' : 'select_account',
        ...(reauth ? { max_age: '0' } : {}),
        access_type: 'online',
      });
      return { url, state, nonce, codeVerifier };
    },

    /**
     * Exchanges the code from `callbackUrl` and returns the verified identity. Access tokens are
     * discarded: Phase 2 needs identity only.
     */
    async completeAuthorization(
      callbackUrl: URL,
      expected: Pick<AuthorizationRequest, 'state' | 'nonce' | 'codeVerifier'>,
    ): Promise<GoogleIdentity> {
      const config = await getConfiguration();
      let claims: oidc.IDToken | undefined;
      try {
        const tokens = await oidc.authorizationCodeGrant(config, callbackUrl, {
          pkceCodeVerifier: expected.codeVerifier,
          expectedState: expected.state,
          expectedNonce: expected.nonce,
          idTokenExpected: true,
        });
        claims = tokens.claims();
      } catch (error) {
        throw new GoogleIdentityError('provider_error', { cause: error });
      }
      if (claims === undefined || typeof claims.email !== 'string') {
        throw new GoogleIdentityError('provider_error');
      }
      if (claims.email_verified !== true) throw new GoogleIdentityError('email_unverified');
      return {
        sub: claims.sub,
        email: claims.email,
        emailVerified: true,
        name: typeof claims.name === 'string' ? claims.name : undefined,
        ...(typeof claims.auth_time === 'number' ? { authTime: claims.auth_time * 1000 } : {}),
      };
    },
  };
}

export type GoogleIdentityClient = ReturnType<typeof createGoogleIdentityClient>;
