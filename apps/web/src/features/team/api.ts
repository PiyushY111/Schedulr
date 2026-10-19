import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type {
  InviteAcceptInput,
  InvitePreview,
  Me,
  TeamInvite,
  TeamInviteCreateInput,
  TeamOverview,
} from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';
import { ME_KEY } from '../auth/api.ts';

export const TEAM_KEY = ['team'] as const;

/** Phase 13 M0: the owner, active co-hosts and open invites (owner only). */
export const teamQueryOptions = queryOptions({
  queryKey: TEAM_KEY,
  queryFn: async () => (await apiClient.get<{ team: TeamOverview }>('/team')).team,
});

/** The accept page's view of an invite; a used or expired link answers 410 INVITE_INVALID. */
export const invitePreviewQueryOptions = (token: string) =>
  queryOptions({
    queryKey: ['invite', token],
    queryFn: async () =>
      (await apiClient.get<{ invite: InvitePreview }>(`/auth/invites/${encodeURIComponent(token)}`))
        .invite,
    retry: false,
  });

function useTeamMutation<Input, Output>(request: (input: Input) => Promise<Output>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSettled: () => queryClient.invalidateQueries({ queryKey: TEAM_KEY }),
  });
}

export const useInviteCoHost = () =>
  useTeamMutation((input: TeamInviteCreateInput) =>
    apiClient.post<{ invite: TeamInvite }>('/team/invites', input),
  );

export const useResendInvite = () =>
  useTeamMutation((id: string) =>
    apiClient.post<{ invite: TeamInvite }>(`/team/invites/${encodeURIComponent(id)}/resend`),
  );

export const useRevokeInvite = () =>
  useTeamMutation((id: string) =>
    apiClient.delete<undefined>(`/team/invites/${encodeURIComponent(id)}`),
  );

export const useRemoveCoHost = () =>
  useTeamMutation((id: string) =>
    apiClient.delete<undefined>(`/team/members/${encodeURIComponent(id)}`),
  );

/** Accepting signs the new co-host in: the response is their `me`. */
export function useAcceptInvite(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: InviteAcceptInput) =>
      apiClient.post<{ me: Me }>(`/auth/invites/${encodeURIComponent(token)}/accept`, input),
    onSuccess: ({ me }) => {
      queryClient.setQueryData(ME_KEY, me);
    },
  });
}

/** Phase 13 M3: a removed co-host's upcoming bookings (round-robin ones can be reassigned). */
export interface HostedBooking {
  uid: string;
  title: string;
  start: string;
  roundRobin: boolean;
}

export const fetchMemberBookings = async (userId: string) =>
  (
    await apiClient.get<{ bookings: HostedBooking[] }>(
      `/team/members/${encodeURIComponent(userId)}/bookings`,
    )
  ).bookings;

export const useReassignAll = () =>
  useMutation({
    mutationFn: (userId: string) =>
      apiClient.post<{ reassigned: string[]; failed: string[]; manual: string[] }>(
        `/team/members/${encodeURIComponent(userId)}/reassign-bookings`,
      ),
  });
