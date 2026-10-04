import { fullImport } from './full-import';
import type { ImportDeps, ImportOutcome } from './full-import';
import type { SyncStateRepository } from './sync-state.repository';

export interface FullResyncDeps extends ImportDeps {
  syncState: Pick<SyncStateRepository, 'setSyncStatus'>;
}

/**
 * Phase 9 M2 `full-resync` (after a 410, or for a calendar without a token yet): the Phase 5
 * windowed import, which collects every page before swapping all of the window's blocks and the
 * fresh sync token in one transaction (and sets the status back to OK) — the old blocks stay
 * meanwhile, so a busy slot never looks free. Runs under the calendar's sync lock.
 */
export async function fullResync(deps: FullResyncDeps, calendarId: string): Promise<ImportOutcome> {
  await deps.syncState.setSyncStatus(calendarId, 'RESYNCING');
  const outcome = await fullImport(deps, calendarId);
  if (outcome.status === 'skipped' && outcome.reason === 'too_many_events')
    await deps.syncState.setSyncStatus(calendarId, 'ERROR', 'too_many_events');
  return outcome;
}
