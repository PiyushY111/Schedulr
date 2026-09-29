import { createHash } from 'node:crypto';

import { decodeJwt } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startFakeOidcIssuer } from '../fake-oidc';
import type { FakeOidcIssuer } from '../fake-oidc';

let idp: FakeOidcIssuer;

beforeAll(async () => {
  idp = await startFakeOidcIssuer();
});

afterAll(async () => {
  await idp.stop();
});

const verifier = 'v'.repeat(43);
const challenge = createHash('sha256').update(verifier).digest('base64url');
const redirectUri = 'http://localhost:3100/cb';

function authUrl() {
  const url = new URL(`${idp.issuer}/authorize`);
  url.search = new URLSearchParams({
    state: 'st',
    nonce: 'n-1',
    code_challenge: challenge,
    redirect_uri: redirectUri,
  }).toString();
  return url;
}

const exchange = (form: Record<string, string>) =>
  fetch(`${idp.issuer}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: idp.clientId,
      client_secret: idp.clientSecret,
      redirect_uri: redirectUri,
      code_verifier: verifier,
      ...form,
    }),
  });

describe('fake OIDC issuer', () => {
  it('publishes discovery metadata and a JWKS', async () => {
    const meta = (await (await fetch(`${idp.issuer}/.well-known/openid-configuration`)).json()) as {
      issuer: string;
      jwks_uri: string;
    };
    const jwks = (await (await fetch(meta.jwks_uri)).json()) as { keys: unknown[] };

    expect(meta.issuer).toBe(idp.issuer);
    expect(jwks.keys).toHaveLength(1);
    expect((await fetch(`${idp.issuer}/nope`)).status).toBe(404);
  });

  it('exchanges an approved code once for an ID token with the nonce and overrides', async () => {
    const { code, state } = idp.approve(authUrl(), { email: 'x@example.com' });

    const first = await exchange({ code });
    const second = await exchange({ code });

    expect(state).toBe('st');
    expect(first.status).toBe(200);
    const { id_token: idToken } = (await first.json()) as { id_token: string };
    expect(decodeJwt(idToken)).toMatchObject({
      nonce: 'n-1',
      email: 'x@example.com',
      aud: idp.clientId,
    });
    expect(second.status).toBe(400);
  });

  it.each([
    ['a wrong PKCE verifier', { code_verifier: 'w'.repeat(43) }, 400],
    ['a wrong redirect_uri', { redirect_uri: 'http://evil.test/cb' }, 400],
    ['a wrong client secret', { client_secret: 'nope' }, 401],
  ])('rejects %s', async (_label, form, status) => {
    const { code } = idp.approve(authUrl());

    expect((await exchange({ code, ...form })).status).toBe(status);
  });
});
