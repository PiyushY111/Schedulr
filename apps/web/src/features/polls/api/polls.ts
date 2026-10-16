import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type {
  BotCheck,
  CreatedPoll,
  FinalizedPoll,
  PollCreate,
  PollDetail,
  PollFinalize,
  PollOptionAvailability,
  PollStatus,
  PollSummary,
  PublicPollView,
  SlotsResponse,
  VoteCreate,
  VoteUpdate,
  VoteView,
} from '@scheduler/shared';

import { apiClient } from '../../../lib/api-client.ts';

export const POLLS_KEY = ['polls'] as const;

const path = (id: string, suffix = '') => `/polls/${encodeURIComponent(id)}${suffix}`;
const publicPath = (token: string, suffix = '') =>
  `/public/polls/${encodeURIComponent(token)}${suffix}`;

/** The owner's polls of one status, newest first. */
export const pollsQuery = (status: PollStatus) =>
  queryOptions({
    queryKey: [...POLLS_KEY, 'list', status] as const,
    queryFn: ({ signal }) => apiClient.get<PollSummary[]>('/polls', { query: { status }, signal }),
  });

/** M5: each option re-checked right now (this poll's holds aside). */
export const pollAvailabilityQuery = (id: string) =>
  queryOptions({
    queryKey: [...POLLS_KEY, id, 'availability'] as const,
    queryFn: ({ signal }) =>
      apiClient.get<PollOptionAvailability[]>(path(id, '/availability'), { signal }),
    staleTime: 15_000,
  });

export const pollQuery = (id: string) =>
  queryOptions({
    queryKey: [...POLLS_KEY, id] as const,
    queryFn: ({ signal }) => apiClient.get<PollDetail>(path(id), { signal }),
  });

/** The owner's free starts for a poll of `duration` over `from`…`to` (the builder's picker). */
export const pollSlotsQuery = (params: {
  from: string;
  to: string;
  tz: string;
  duration: number;
}) =>
  queryOptions({
    queryKey: [...POLLS_KEY, 'slots', params.from, params.to, params.tz, params.duration] as const,
    queryFn: ({ signal }) =>
      apiClient.get<SlotsResponse>('/polls/slots', { query: params, signal }),
    staleTime: 30_000,
  });

function useRefreshPolls() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: POLLS_KEY });
}

export function useCreatePoll() {
  const refresh = useRefreshPolls();
  return useMutation({
    mutationFn: (input: PollCreate) => apiClient.post<CreatedPoll>('/polls', input),
    onSuccess: () => refresh(),
  });
}

/** M5: the chosen option becomes a booking. */
export function useFinalizePoll(id: string) {
  const refresh = useRefreshPolls();
  return useMutation({
    mutationFn: (input: PollFinalize) =>
      apiClient.post<FinalizedPoll>(path(id, '/finalize'), input),
    onSettled: () => refresh(),
  });
}

export function useCancelPoll() {
  const refresh = useRefreshPolls();
  return useMutation({
    mutationFn: (id: string) => apiClient.post<PollDetail>(path(id, '/cancel')),
    onSuccess: () => refresh(),
  });
}

/** D2: the public link again, for "Copy". */
export const fetchPollUrl = (id: string) => apiClient.get<{ url: string }>(path(id, '/url'));

// --- public ------------------------------------------------------------------------------

export const publicPollQuery = (token: string) =>
  queryOptions({
    queryKey: ['public-poll', token] as const,
    queryFn: ({ signal }) => apiClient.get<PublicPollView>(publicPath(token), { signal }),
  });

export const ownVoteQuery = (token: string, editToken: string) =>
  queryOptions({
    queryKey: ['public-poll', token, 'vote', editToken] as const,
    queryFn: ({ signal }) =>
      apiClient.get<VoteView>(publicPath(token, `/votes/${encodeURIComponent(editToken)}`), {
        signal,
      }),
  });

export function useVote(token: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // The form shows its own messages (409 "already on the poll", 410 "closed").
    meta: { handlesRateLimit: true },
    mutationFn: ({ vote, bot }: { vote: VoteCreate; bot?: BotCheck | undefined }) =>
      apiClient.post<VoteView>(
        publicPath(token, '/votes'),
        bot === undefined ? vote : { ...vote, bot },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: publicPollQuery(token).queryKey }),
  });
}

export function useUpdateVote(token: string, editToken: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (update: VoteUpdate) =>
      apiClient.put<VoteView>(publicPath(token, `/votes/${encodeURIComponent(editToken)}`), update),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['public-poll', token] }),
  });
}
