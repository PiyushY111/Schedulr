import { queryOptions, useMutation } from '@tanstack/react-query';

import type { FeedbackPageView } from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';

const path = (token: string) => `/public/feedback/${encodeURIComponent(token)}`;

export const feedbackQuery = (token: string) =>
  queryOptions({
    queryKey: ['feedback', token],
    queryFn: ({ signal }) => apiClient.get<FeedbackPageView>(path(token), { signal }),
    retry: false,
  });

export const useSubmitFeedback = (token: string) =>
  useMutation({
    mutationFn: (input: { rating: number; comment?: string }) =>
      apiClient.post<{ received: true }>(path(token), input),
  });
