import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { exportJWK, generateKeyPair, SignJWT } from 'jose';

/** Claims placed in the ID token; tests override any of them (wrong nonce, aud, …). */
export interface FakeIdTokenClaims {
  iss: string;
  aud: string;
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
  nonce?: string;
  /** When the user last actually signed in (seconds): Google sends it for max_age requests. */
  auth_time?: number;
  iat: number;
  exp: number;
}

export interface FakeOidcIssuer {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /**
   * Plays the user approving the consent screen for `authUrl` (as built by the app): returns the
   * query the provider would send to the redirect URI. `claims` override the ID token.
   */
  approve(
    authUrl: string | URL,
    claims?: Partial<FakeIdTokenClaims>,
  ): { code: string; state: string };
  stop(): Promise<void>;
}

interface PendingCode {
  nonce: string | null;
  challenge: string | null;
  redirectUri: string | null;
  claims: Partial<FakeIdTokenClaims>;
}

const KEY_ID = 'fake-key-1';
const HOUR_SEC = 3_600;

async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  let body = '';
  for await (const chunk of req) body += String(chunk);
  return new URLSearchParams(body);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

const s256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

/**
 * A local OpenID Provider standing in for Google: discovery, JWKS and a token endpoint that
 * enforces client credentials, one-time codes, redirect_uri and PKCE S256. Plain HTTP on
 * 127.0.0.1, so clients must allow insecure requests in tests.
 */
export async function startFakeOidcIssuer({
  clientId = 'test-client-id',
  clientSecret = 'test-client-secret',
} = {}): Promise<FakeOidcIssuer> {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: KEY_ID, alg: 'RS256', use: 'sig' };
  const codes = new Map<string, PendingCode>();
  let issuer = '';

  const signIdToken = (pending: PendingCode) => {
    const now = Math.floor(Date.now() / 1000);
    const claims: FakeIdTokenClaims = {
      iss: issuer,
      aud: clientId,
      sub: 'google-sub-1',
      email: 'jane@gmail.com',
      email_verified: true,
      name: 'Jane Google',
      iat: now,
      exp: now + HOUR_SEC,
      ...(pending.nonce === null ? {} : { nonce: pending.nonce }),
      ...pending.claims,
    };
    return new SignJWT({ ...claims })
      .setProtectedHeader({ alg: 'RS256', kid: KEY_ID })
      .sign(privateKey);
  };

  async function token(req: IncomingMessage, res: ServerResponse) {
    const form = await readForm(req);
    if (form.get('client_id') !== clientId || form.get('client_secret') !== clientSecret) {
      sendJson(res, 401, { error: 'invalid_client' });
      return;
    }
    const code = form.get('code') ?? '';
    const pending = codes.get(code);
    codes.delete(code); // one-time
    const verifier = form.get('code_verifier');
    const valid =
      pending !== undefined &&
      form.get('grant_type') === 'authorization_code' &&
      form.get('redirect_uri') === pending.redirectUri &&
      verifier !== null &&
      s256(verifier) === pending.challenge;
    if (!valid) {
      sendJson(res, 400, { error: 'invalid_grant' });
      return;
    }
    sendJson(res, 200, {
      access_token: 'fake-access-token',
      token_type: 'Bearer',
      expires_in: HOUR_SEC,
      scope: 'openid email profile',
      id_token: await signIdToken(pending),
    });
  }

  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', issuer).pathname;
    if (req.method === 'GET' && path === '/.well-known/openid-configuration') {
      sendJson(res, 200, {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
      });
      return;
    }
    if (req.method === 'GET' && path === '/jwks') {
      sendJson(res, 200, { keys: [jwk] });
      return;
    }
    if (req.method === 'POST' && path === '/token') {
      void token(req, res);
      return;
    }
    sendJson(res, 404, { error: 'not_found' });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  issuer = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;

  return {
    issuer,
    clientId,
    clientSecret,
    approve(authUrl, claims = {}) {
      const params = new URL(authUrl).searchParams;
      const code = randomBytes(16).toString('base64url');
      codes.set(code, {
        nonce: params.get('nonce'),
        challenge: params.get('code_challenge'),
        redirectUri: params.get('redirect_uri'),
        claims,
      });
      return { code, state: params.get('state') ?? '' };
    },
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error === undefined) resolve();
          else reject(error);
        });
      }),
  };
}
