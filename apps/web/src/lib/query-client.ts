import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';

import { ApiError } from './api-client.ts';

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
  const notify = (error: unknown) => {
    if (error instanceof ApiError && error.code === 'UNAUTHORIZED') {
      sessionLostHandlers.get(client)?.();
    }
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: notify }),
    mutationCache: new MutationCache({ onError: notify }),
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
