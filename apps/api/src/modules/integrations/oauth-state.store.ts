import type { Redis } from 'ioredis';
import { z } from 'zod';

const KEY_PREFIX = 'oauth:gcal:';
export const CALENDAR_OAUTH_STATE_TTL_SEC = 10 * 60;

const savedSchema = z.object({ userId: z.string(), codeVerifier: z.string() });
export type SavedCalendarState = z.infer<typeof savedSchema>;

/** One pending "Connect Google Calendar" per `state`: 10 minutes, single use (GETDEL). */
export function createCalendarOAuthStateStore(redis: Pick<Redis, 'set' | 'getdel'>) {
  return {
    async save(state: string, saved: SavedCalendarState): Promise<void> {
      await redis.set(
        `${KEY_PREFIX}${state}`,
        JSON.stringify(saved),
        'EX',
        CALENDAR_OAUTH_STATE_TTL_SEC,
        'NX',
      );
    },
    async take(state: string): Promise<SavedCalendarState | null> {
      const raw = await redis.getdel(`${KEY_PREFIX}${state}`);
      if (raw === null) return null;
      const parsed = savedSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    },
  };
}

export type CalendarOAuthStateStore = ReturnType<typeof createCalendarOAuthStateStore>;
export const calendarOAuthStateKey = (state: string) => `${KEY_PREFIX}${state}`;
