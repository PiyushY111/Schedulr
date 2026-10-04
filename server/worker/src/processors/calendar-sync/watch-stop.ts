import type { WatchDeps } from './watch-start';
import { shouldWatch } from './watch-start';

export type WatchStopOutcome =
  { status: 'stopped' } | { status: 'skipped'; reason: 'no_channel' | 'still_wanted' };

/**
 * `watch-stop`: closes the calendar's channel when it should not have one (conflict checking
 * off, push sync off, connection unusable). Re-checks first, so a quick off→on toggle keeps it.
 * Without a usable connection Google cannot be called: the channel is only forgotten locally
 * and expires on its own. Clears only the channel it stopped (a renewal may have replaced it).
 */
export async function watchStop(deps: WatchDeps, calendarId: string): Promise<WatchStopOutcome> {
  const target = await deps.repository.findWatchTarget(calendarId);
  const watch = target?.watch ?? null;
  if (target === null || watch === null) return { status: 'skipped', reason: 'no_channel' };
  if (shouldWatch(target, deps.push) === null) return { status: 'skipped', reason: 'still_wanted' };

  const { channelId, resourceId } = watch;
  if (target.connectionStatus === 'ACTIVE') {
    await deps.provider.stopChannel(deps.tokens.forConnection(target.connectionId), {
      channelId,
      resourceId,
    });
  }
  await deps.repository.clearWatch(calendarId, channelId);
  return { status: 'stopped' };
}
