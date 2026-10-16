import { z } from 'zod';

import { ProviderNotFoundError } from '../errors';
import type { AccessTokenSource, ChannelRef, WatchChannel, WatchRequest } from '../types';

import type { GoogleFetch } from './http';

/** Google's channel resource; `expiration` is epoch ms as a string. */
const channelSchema = z.object({
  resourceId: z.string().min(1),
  expiration: z.string().regex(/^\d+$/),
});

/**
 * Phase 9 push channels (`events.watch` / `channels.stop`). Notifications carry no event data,
 * only "something changed"; incremental sync fetches the changes.
 */
export function createWatchApi(google: GoogleFetch) {
  return {
    watchEvents: async (
      auth: AccessTokenSource,
      calendarId: string,
      { channelId, token, address, ttlSeconds }: WatchRequest,
    ): Promise<WatchChannel> => {
      const channel = await google({
        auth,
        method: 'POST',
        path: `/calendars/${encodeURIComponent(calendarId)}/events/watch`,
        body: {
          id: channelId,
          type: 'web_hook',
          address,
          token,
          params: { ttl: String(ttlSeconds) },
        },
        schema: channelSchema,
        schemaName: 'Channel',
      });
      return { resourceId: channel.resourceId, expiresAt: Number(channel.expiration) };
    },

    stopChannel: async (auth: AccessTokenSource, { channelId, resourceId }: ChannelRef) => {
      try {
        await google({
          auth,
          method: 'POST',
          path: '/channels/stop',
          body: { id: channelId, resourceId },
        });
      } catch (error) {
        // Already expired or stopped: the goal is reached.
        if (!(error instanceof ProviderNotFoundError)) throw error;
      }
    },
  };
}
