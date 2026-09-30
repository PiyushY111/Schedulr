import type { JobsOptions } from 'bullmq';

export interface CalendarSyncQueue {
  readonly name: 'calendar-sync';
  add(name: string, data: unknown, opts?: JobsOptions): Promise<unknown>;
}
