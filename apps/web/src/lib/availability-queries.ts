import type { QueryClient } from '@tanstack/react-query';

/**
 * Phase 9: queries that show the effect of rules, holidays and vacations. Every mutation of
 * those refreshes them (the owner preview and the owner calendar).
 */
export const AVAILABILITY_VIEW_KEYS = [['availability-preview'], ['owner-calendar']] as const;

export async function invalidateAvailabilityViews(queryClient: QueryClient): Promise<void> {
  await Promise.all(
    AVAILABILITY_VIEW_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}
