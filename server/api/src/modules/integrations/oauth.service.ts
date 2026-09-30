import { randomUUID } from 'node:crypto';

import type { JobsOptions } from 'bullmq';
import type { Redis } from 'ioredis';

import { invalidateAvailability } from '@scheduler/cache';
import {
  challengeS256,
  createState,
  createVerifier,
  REQUIRED_CALENDAR_SCOPES,
  tokenAad,
} from '@scheduler/integrations';
import type { GoogleOAuthClient, TokenCrypto } from '@scheduler/integrations';
import { enqueueCalendarListSync } from '@scheduler/jobs';
import type { QueueName } from '@scheduler/jobs';
import { toDbInstant } from '@scheduler/scheduling';
import type { CalendarCallbackError } from '@scheduler/shared';

import type { Clock } from '../../lib/clock';
import { NotFoundError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';

import type { CalendarOAuthStateStore } from './oauth-state.store';
import type { IntegrationsRepository } from './repository';

export interface CalendarSyncQueue {
  readonly name: typeof QueueName.CALENDAR_SYNC;
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
}

export interface OAuthServiceDeps {
  /** Undefined when Google Calendar is not configured: connecting is a 404. */
  oauth: GoogleOAuthClient | undefined;
  states: CalendarOAuthStateStore;
  repository: IntegrationsRepository;
  cipher: TokenCrypto;
  syncQueue: CalendarSyncQueue;
  redis: Pick<Redis, 'incr'>;
  clock: Clock;
  logger: Logger;
}

export interface CallbackInput {
  code: string | undefined;
  state: string | undefined;
  error: string | undefined;
  /** The signed-in user now (the cookie came along on Google's top-level redirect). */
  userId: string | undefined;
}

export type CallbackResult = { ok: true } | { ok: false; error: CalendarCallbackError };

const fail = (error: CalendarCallbackError): CallbackResult => ({ ok: false, error });

/** Connect, callback and disconnect for Google Calendar (offline access, PKCE, incremental scopes). */
export function createOAuthService(deps: OAuthServiceDeps) {
  const { states, repository, cipher, logger } = deps;

  const requireOAuth = () => {
    if (deps.oauth === undefined) throw new NotFoundError('Google Calendar is not configured');
    return deps.oauth;
  };

  async function enqueueListSync(connectionId: string) {
    await enqueueCalendarListSync(deps.syncQueue, connectionId, deps.clock.now());
  }

  async function store(
    userId: string,
    code: string,
    codeVerifier: string,
    oauth: GoogleOAuthClient,
  ): Promise<CallbackResult> {
    let tokens;
    let account;
    try {
      tokens = await oauth.exchangeCode({ code, codeVerifier });
      account = await oauth.verifyIdToken(tokens.idToken ?? '');
    } catch (error) {
      logger.warn(
        { err: error, event: 'calendar.connect_exchange_failed' },
        'Google Calendar code exchange failed',
      );
      return fail('exchange_failed');
    }
    // Google's granular consent lets people untick boxes: every calendar scope must be there.
    if (!REQUIRED_CALENDAR_SCOPES.every((scope) => tokens.scopes.includes(scope)))
      return fail('missing_scopes');

    const rows = await repository.findConnectionByAccount(account.sub);
    if (rows.some((row) => row.userId !== userId)) return fail('account_in_use');
    const existing = rows.find((row) => row.userId === userId);
    // Without a refresh token there is no offline access; a reconnect may keep the stored one.
    if (tokens.refreshToken === null && existing === undefined) return fail('exchange_failed');

    // The id is part of the AAD, so it exists before anything is encrypted.
    const id = existing?.id ?? randomUUID();
    await repository.upsertConnection({
      id,
      userId,
      providerAccountId: account.sub,
      email: account.email,
      encryptedAccessToken: cipher.encrypt(tokens.accessToken, tokenAad(id, 'access')),
      encryptedRefreshToken:
        tokens.refreshToken === null
          ? undefined
          : cipher.encrypt(tokens.refreshToken, tokenAad(id, 'refresh')),
      accessTokenExpiresAt: toDbInstant(tokens.expiresAt),
      scopes: tokens.scopes,
    });
    logger.info(
      { event: 'calendar.connected', userId, connectionId: id, reconnect: existing !== undefined },
      'Google Calendar connected',
    );
    await enqueueListSync(id);
    return { ok: true };
  }

  return {
    available: () => deps.oauth !== undefined,

    async startConnect(
      userId: string,
      loginHint: string | undefined,
    ): Promise<{ authorizeUrl: string }> {
      const oauth = requireOAuth();
      const state = createState();
      const codeVerifier = createVerifier();
      await states.save(state, { userId, codeVerifier });
      return {
        authorizeUrl: oauth.authorizeUrl({
          state,
          codeChallenge: challengeS256(codeVerifier),
          loginHint,
        }),
      };
    },

    /** Never throws for the owner's mistakes: every outcome becomes a redirect with a code. */
    async handleCallback({ code, state, error, userId }: CallbackInput): Promise<CallbackResult> {
      // Consume the state first, whatever happens next: it is single use.
      const saved = state === undefined ? null : await states.take(state);
      // Not configured is a redirect too: the callback never answers with JSON.
      if (deps.oauth === undefined) return fail('not_configured');
      const oauth = deps.oauth;
      if (error !== undefined)
        return fail(error === 'access_denied' ? 'access_denied' : 'provider_error');
      if (saved === null || code === undefined) return fail('invalid_state');
      if (userId === undefined || userId !== saved.userId) return fail('session_mismatch');
      return store(saved.userId, code, saved.codeVerifier, oauth);
    },

    async disconnect(userId: string, connectionId: string): Promise<void> {
      const connection = await repository.findConnection(userId, connectionId);
      if (connection === null) throw new NotFoundError('Connection not found');
      try {
        const refreshToken = cipher.decrypt(
          connection.encryptedRefreshToken,
          tokenAad(connection.id, 'refresh'),
        );
        await deps.oauth?.revoke(refreshToken);
      } catch (revokeError) {
        // Best effort: the row goes either way, and Google access can be removed by the owner.
        logger.warn({ err: revokeError, connectionId }, 'Could not revoke the Google token');
      }
      await repository.deleteConnection(userId, connectionId);
      // Pending sync jobs for it find no connection and do nothing.
      await invalidateAvailability(deps.redis, userId);
      logger.info(
        { event: 'calendar.disconnected', userId, connectionId },
        'Google Calendar disconnected',
      );
    },
  };
}

export type OAuthService = ReturnType<typeof createOAuthService>;
