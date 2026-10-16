import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type {
  DeleteAccountInput,
  Me,
  PreferencesUpdate,
  ProfileUpdate,
  UsernameIssue,
} from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';
import { ME_KEY } from '../auth/api.ts';

export interface SessionView {
  id: string;
  userAgent: string | null;
  ipPrefix: string | null;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

export type UsernameAvailability =
  { available: true } | { available: false; reason: UsernameIssue | 'taken' };

export const SESSIONS_KEY = ['sessions'] as const;

export const sessionsQueryOptions = queryOptions({
  queryKey: SESSIONS_KEY,
  queryFn: () => apiClient.get<SessionView[]>('/me/sessions'),
});

export const usernameAvailabilityQueryOptions = (username: string) =>
  queryOptions({
    queryKey: ['username-availability', username],
    // TanStack Query aborts the signal when a newer key replaces this one: stale checks die.
    queryFn: ({ signal }) =>
      apiClient.get<UsernameAvailability>('/users/username-availability', {
        query: { username },
        signal,
      }),
    staleTime: 30_000,
  });

/** Mutations answering `{ me }`: the cache is updated from the response (no refetch). */
function useMeMutation<Input>(send: (input: Input) => Promise<{ me: Me }>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: ({ me }) => {
      queryClient.setQueryData(ME_KEY, me);
    },
  });
}

export const useUpdateProfile = () =>
  useMeMutation((patch: ProfileUpdate) => apiClient.patch<{ me: Me }>('/me/profile', patch));

export const useUpdatePreferences = () =>
  useMeMutation((patch: PreferencesUpdate) =>
    apiClient.patch<{ me: Me }>('/me/preferences', patch),
  );

export const useConfirmEmailChange = () =>
  useMeMutation((token: string) => apiClient.post<{ me: Me }>('/me/email/confirm', { token }));

export const useUnlinkGoogle = () =>
  useMeMutation(() => apiClient.delete<{ me: Me }>('/auth/google'));

export const useRemoveAvatar = () =>
  useMeMutation(() => apiClient.delete<{ me: Me }>('/me/avatar'));

/** Multi-user: deletes the account; afterwards nothing from the session may stay cached. */
export function useDeleteAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: DeleteAccountInput) =>
      apiClient.post<undefined>('/me/delete-account', input),
    onSuccess: () => {
      queryClient.clear();
      queryClient.setQueryData(ME_KEY, null);
    },
  });
}

export function useRevokeSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiClient.delete<undefined>(`/me/sessions/${encodeURIComponent(id)}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SESSIONS_KEY }),
  });
}

export function useRevokeOtherSessions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<{ revoked: number }>('/me/sessions/revoke-others'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SESSIONS_KEY }),
  });
}

export function useChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { currentPassword?: string; newPassword: string }) =>
      apiClient.post<undefined>('/me/password', input),
    onSuccess: async () => {
      // Other sessions were revoked; a Google-only owner now has a password.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: SESSIONS_KEY }),
        queryClient.invalidateQueries({ queryKey: ME_KEY }),
      ]);
    },
  });
}

export const useRequestEmailChange = () =>
  useMutation({
    mutationFn: (input: { newEmail: string; currentPassword?: string }) =>
      apiClient.post<unknown>('/me/email', input),
  });
