import { describe, expect, it, vi } from 'vitest';

import { ProviderNotConfiguredError, ProviderReauthRequiredError } from '../../errors';
import type { OAuthTokenSet } from '../oauth-client';
import { OAUTH_HTTP_TIMEOUT_MS, unconfiguredOAuth } from '../oauth-client';
import {
  ConnectionMissingError,
  createTokenManager,
  REFRESH_LOCK_TTL_MS,
  tokenAad,
} from '../token-manager';
import type { ConnectionTokenStore, Lock, StoredTokens, TokenCrypto } from '../token-manager';

const NOW = 1_000_000_000;
const ID = 'conn-1';

/** Readable "ciphertext": `enc(<aad>|<plaintext>)`; tokens marked `old:` need re-encryption. */
const cipher: TokenCrypto = {
  encrypt: (plaintext, aad) => `enc(${aad}|${plaintext})`,
  decrypt: (token, aad) => {
    const match = /^(?:old:)?enc\((.*)\|(.*)\)$/.exec(token);
    if (match?.[1] !== aad) throw new Error('wrong aad');
    return match[2] ?? '';
  },
  needsReencrypt: (token) => token.startsWith('old:'),
};

/** A real mutual exclusion inside one process. */
function memoryLock(): Lock {
  let tail = Promise.resolve();
  return {
    withLock<T>(_key: string, _ttl: number, fn: () => Promise<T>) {
      const run = tail.then(fn);
      tail = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    },
  };
}

function setup(stored: Partial<StoredTokens> = {}) {
  let tokens: StoredTokens | null = {
    encryptedAccessToken: cipher.encrypt('access-0', tokenAad(ID, 'access')),
    encryptedRefreshToken: cipher.encrypt('refresh-0', tokenAad(ID, 'refresh')),
    expiresAt: NOW + 5 * 60_000,
    status: 'ACTIVE',
    ...stored,
  };
  const store: ConnectionTokenStore & { reasons: string[] } = {
    reasons: [],
    load: vi.fn(() => Promise.resolve(tokens)),
    saveTokens: vi.fn(
      (
        _id: string,
        next: { encryptedAccessToken: string; encryptedRefreshToken?: string; expiresAt: number },
      ) => {
        if (tokens !== null) tokens = { ...tokens, ...next };
        return Promise.resolve();
      },
    ),
    markNeedsReconnect(_id: string, reason: string) {
      store.reasons.push(reason);
      if (tokens !== null) tokens = { ...tokens, status: 'NEEDS_RECONNECT' };
      return Promise.resolve();
    },
  };
  let n = 0;
  const refresh = vi.fn(async (): Promise<OAuthTokenSet> => {
    await Promise.resolve();
    n += 1;
    return {
      accessToken: `access-${String(n)}`,
      refreshToken: null,
      expiresAt: NOW + 3_600_000,
      scopes: [],
      idToken: null,
    };
  });
  const manager = createTokenManager({
    store,
    cipher,
    oauth: { refresh },
    lock: memoryLock(),
    now: () => NOW,
  });
  return { manager, store, refresh, current: () => tokens, clear: () => (tokens = null) };
}

describe('token manager', () => {
  it('returns a token valid for 5 more minutes without refreshing', async () => {
    const { manager, refresh } = setup();

    expect(await manager.forConnection(ID).getAccessToken()).toBe('access-0');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes a token that expires within a minute, and saves it encrypted', async () => {
    const { manager, refresh, current } = setup({ expiresAt: NOW + 30_000 });

    expect(await manager.forConnection(ID).getAccessToken()).toBe('access-1');
    expect(refresh).toHaveBeenCalledWith('refresh-0');
    expect(current()).toMatchObject({
      encryptedAccessToken: `enc(${tokenAad(ID, 'access')}|access-1)`,
      expiresAt: NOW + 3_600_000,
    });
  });

  it('makes exactly one refresh call for 10 concurrent requests', async () => {
    const { manager, refresh } = setup({ expiresAt: NOW - 1 });

    const tokens = await Promise.all(
      Array.from({ length: 10 }, () => manager.forConnection(ID).getAccessToken()),
    );

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(new Set(tokens)).toEqual(new Set(['access-1']));
  });

  it('forceRefresh refreshes even a fresh token', async () => {
    const { manager, refresh } = setup();

    expect(await manager.forConnection(ID).forceRefresh()).toBe('access-1');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('marks the connection on invalid_grant and fails without retrying', async () => {
    const { manager, store, refresh } = setup({ expiresAt: NOW - 1 });
    refresh.mockRejectedValueOnce(new ProviderReauthRequiredError());

    await expect(manager.forConnection(ID).getAccessToken()).rejects.toBeInstanceOf(
      ProviderReauthRequiredError,
    );
    expect(store.reasons).toEqual(['invalid_grant']);
    await expect(manager.forConnection(ID).getAccessToken()).rejects.toBeInstanceOf(
      ProviderReauthRequiredError,
    );
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('keeps other refresh errors as they are', async () => {
    const { manager, store, refresh } = setup({ expiresAt: NOW - 1 });
    refresh.mockRejectedValueOnce(new Error('network'));

    await expect(manager.forConnection(ID).getAccessToken()).rejects.toThrow('network');
    expect(store.reasons).toEqual([]);
  });

  it('re-encrypts a refresh token under an old key, and stores a rotated one', async () => {
    const { manager, refresh, current } = setup({
      expiresAt: NOW - 1,
      encryptedRefreshToken: `old:${cipher.encrypt('refresh-0', tokenAad(ID, 'refresh'))}`,
    });

    await manager.forConnection(ID).getAccessToken();
    expect(current()?.encryptedRefreshToken).toBe(`enc(${tokenAad(ID, 'refresh')}|refresh-0)`);

    refresh.mockResolvedValueOnce({
      accessToken: 'a',
      refreshToken: 'refresh-new',
      expiresAt: NOW,
      scopes: [],
      idToken: null,
    });
    await manager.forConnection(ID).forceRefresh();
    expect(current()?.encryptedRefreshToken).toBe(`enc(${tokenAad(ID, 'refresh')}|refresh-new)`);
  });

  it('fails clearly when the connection is gone', async () => {
    const { manager, clear } = setup();
    clear();

    await expect(manager.forConnection(ID).getAccessToken()).rejects.toBeInstanceOf(
      ConnectionMissingError,
    );
  });
});

describe('refresh lock timing', () => {
  it('outlives a refresh that takes the whole HTTP timeout, with room for the DB work', () => {
    // A lock expiring mid-refresh lets a second refresh run at once, and waiters (who wait at
    // most the TTL) would give up while the first is still inside its timeout.
    expect(REFRESH_LOCK_TTL_MS).toBeGreaterThanOrEqual(2 * OAUTH_HTTP_TIMEOUT_MS);
  });
});

describe('without Google credentials', () => {
  it('fails a refresh as a setup problem and leaves the connection ACTIVE', async () => {
    const { store, current } = setup({ expiresAt: NOW + 30_000 });
    const manager = createTokenManager({
      store,
      cipher,
      oauth: unconfiguredOAuth(),
      lock: memoryLock(),
      now: () => NOW,
    });

    await expect(manager.forConnection(ID).getAccessToken()).rejects.toBeInstanceOf(
      ProviderNotConfiguredError,
    );
    expect(store.reasons).toEqual([]);
    expect(current()?.status).toBe('ACTIVE');
  });
});
