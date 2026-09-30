import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type { QuestionsBody, QuestionView } from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';

const path = (eventTypeId: string) => `/event-types/${encodeURIComponent(eventTypeId)}/questions`;

export const questionsQuery = (eventTypeId: string) =>
  queryOptions({
    queryKey: ['event-types', eventTypeId, 'questions'] as const,
    queryFn: ({ signal }) => apiClient.get<QuestionView[]>(path(eventTypeId), { signal }),
  });

/** Saves the whole ordered list (the API replaces it). */
export function useSaveQuestions(eventTypeId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: QuestionsBody) => apiClient.put<QuestionView[]>(path(eventTypeId), body),
    onSuccess: (saved) => {
      queryClient.setQueryData(questionsQuery(eventTypeId).queryKey, saved);
    },
  });
}
