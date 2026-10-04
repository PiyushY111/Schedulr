import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';

import { ApiError } from './api-client.ts';
import { notifyRateLimited } from './rate-limit-toast.tsx';

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError) {
    if (error.status >= 400 && error.status < 500) {
      return false;
    }
  }
  return failureCount < 2;
}

const sessionLostHandlers = new WeakMap<QueryClient, () => void>();

/**
 * What to do when a request finds the session gone (`UNAUTHORIZED`: revoked on another device,
 * expired). Not `INVALID_CREDENTIALS`, which is a failed login, not a lost session.
 */
export function onSessionLost(client: QueryClient, handler: () => void): void {
  sessionLostHandlers.set(client, handler);
}

export function createQueryClient(): QueryClient {
  const notify = (error: unknown, { handlesRateLimit = false } = {}) => {
    if (!(error instanceof ApiError)) return;
    if (error.code === 'UNAUTHORIZED') sessionLostHandlers.get(client)?.();
    // A screen that shows its own countdown (the booking form) opts out of the toast.
    if (error.code === 'RATE_LIMITED' && !handlesRateLimit) notifyRateLimited(error.retryAfterSec);
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error) => {
        notify(error);
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        notify(error, { handlesRateLimit: mutation.meta?.handlesRateLimit === true });
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: shouldRetryQuery,
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
  return client;
}

export const queryClient = createQueryClient();
