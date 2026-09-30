import type { EpochMs } from '@scheduler/scheduling';

import { ProviderReauthRequiredError } from '../errors';
import type { AccessTokenSource } from '../types';

import { OAUTH_HTTP_TIMEOUT_MS } from './oauth-client';
import type { GoogleOAuthClient } from './oauth-client';

/** Refresh this long before Google's expiry, so a token never dies mid-request. */
export const REFRESH_SKEW_MS = 60_000;
/**
 * Longer than a refresh can take (Google's timeout, plus loading and saving the tokens), so the
 * lock never expires under a refresh in flight and waiters don't give up on a slow one.
 */
export const REFRESH_LOCK_TTL_MS = 3 * OAUTH_HTTP_TIMEOUT_MS;

export interface StoredTokens {
  encryptedAccessToken: string;
  encryptedRefreshToken: string;
  expiresAt: EpochMs;
  status: 'ACTIVE' | 'NEEDS_RECONNECT';
}

/** Implemented by the api and worker repositories (packages/integrations never touches the DB). */
export interface ConnectionTokenStore {
  load(connectionId: string): Promise<StoredTokens | null>;
  saveTokens(
    connectionId: string,
    tokens: { encryptedAccessToken: string; encryptedRefreshToken?: string; expiresAt: EpochMs },
  ): Promise<void>;
  markNeedsReconnect(connectionId: string, reason: string): Promise<void>;
}

/** Cross-process mutual exclusion (Redis `SET NX PX` + compare-and-delete release). */
export interface Lock {
  withLock<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T>;
}

/** The subset of `TokenCipher` (@scheduler/shared/crypto) the manager uses. */
export interface TokenCrypto {
  encrypt(plaintext: string, aad: string): string;
  decrypt(token: string, aad: string): string;
  needsReencrypt(token: string): boolean;
}

/** Binds each ciphertext to its row and field: copied elsewhere, it no longer decrypts. */
export const tokenAad = (connectionId: string, field: 'access' | 'refresh'): string =>
  `calendar-connection:${connectionId}:${field}`;

export interface TokenManagerDeps {
  store: ConnectionTokenStore;
  cipher: TokenCrypto;
  oauth: Pick<GoogleOAuthClient, 'refresh'>;
  lock: Lock;
  now: () => EpochMs;
}

export interface TokenManager {
  forConnection(connectionId: string): AccessTokenSource;
}

export class ConnectionMissingError extends Error {
  constructor(connectionId: string) {
    super(`Calendar connection ${connectionId} no longer exists`);
    this.name = 'ConnectionMissingError';
  }
}

export function createTokenManager({
  store,
  cipher,
  oauth,
  lock,
  now,
}: TokenManagerDeps): TokenManager {
  async function load(connectionId: string): Promise<StoredTokens> {
    const tokens = await store.load(connectionId);
    if (tokens === null) throw new ConnectionMissingError(connectionId);
    if (tokens.status === 'NEEDS_RECONNECT') throw new ProviderReauthRequiredError();
    return tokens;
  }

  const fresh = (tokens: StoredTokens) => tokens.expiresAt - now() > REFRESH_SKEW_MS;

  async function refresh(connectionId: string, force: boolean): Promise<string> {
    return lock.withLock(`lock:gtoken:${connectionId}`, REFRESH_LOCK_TTL_MS, async () => {
      // Another process may have refreshed while we waited for the lock.
      const tokens = await load(connectionId);
      if (!force && fresh(tokens))
        return cipher.decrypt(tokens.encryptedAccessToken, tokenAad(connectionId, 'access'));

      const refreshToken = cipher.decrypt(
        tokens.encryptedRefreshToken,
        tokenAad(connectionId, 'refresh'),
      );
      let next;
      try {
        next = await oauth.refresh(refreshToken);
      } catch (error) {
        if (error instanceof ProviderReauthRequiredError)
          await store.markNeedsReconnect(connectionId, 'invalid_grant');
        throw error;
      }
      // Rotate the refresh token if Google sent a new one, or if it is under an old key.
      const newRefresh =
        next.refreshToken ??
        (cipher.needsReencrypt(tokens.encryptedRefreshToken) ? refreshToken : null);
      await store.saveTokens(connectionId, {
        encryptedAccessToken: cipher.encrypt(next.accessToken, tokenAad(connectionId, 'access')),
        ...(newRefresh === null
          ? {}
          : {
              encryptedRefreshToken: cipher.encrypt(newRefresh, tokenAad(connectionId, 'refresh')),
            }),
        expiresAt: next.expiresAt,
      });
      return next.accessToken;
    });
  }

  return {
    forConnection(connectionId) {
      return {
        async getAccessToken() {
          const tokens = await load(connectionId);
          if (fresh(tokens))
            return cipher.decrypt(tokens.encryptedAccessToken, tokenAad(connectionId, 'access'));
          return refresh(connectionId, false);
        },
        forceRefresh: () => refresh(connectionId, true),
      };
    },
  };
}
