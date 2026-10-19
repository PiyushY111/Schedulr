import type { RecurrenceFrequency } from '@scheduler/shared';

/** Phase 13 M5: how a series' frequency reads. */
export const FREQUENCY_LABELS: Record<RecurrenceFrequency, string> = {
  WEEKLY: 'Weekly',
  BIWEEKLY: 'Every 2 weeks',
};
