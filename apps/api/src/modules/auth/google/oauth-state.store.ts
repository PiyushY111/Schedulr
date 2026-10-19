import type { Redis } from 'ioredis';
import { z } from 'zod';

const KEY_PREFIX = 'oauth:';
export const OAUTH_STATE_TTL_SEC = 10 * 60;

export const GOOGLE_INTENTS = ['login', 'signup', 'link', 'reauth', 'invite'] as const;
export type GoogleIntent = (typeof GOOGLE_INTENTS)[number];

const savedStateSchema = z.object({
  codeVerifier: z.string(),
  nonce: z.string(),
  intent: z.enum(GOOGLE_INTENTS),
  next: z.string(),
  /** link / reauth: the owner who started it; the callback must come from the same owner. */
  userId: z.string().optional(),
  /** signup / invite: the browser's zone, captured at start. */
  timeZone: z.string().optional(),
  /** Phase 13 invite: the co-host invite token from the accept page. */
  inviteToken: z.string().optional(),
});

export type SavedOAuthState = z.infer<typeof savedStateSchema>;

/** One pending Google sign-in per `state`, 10 minutes, single use (GETDEL). */
export function createOAuthStateStore(redis: Redis) {
  return {
    async save(state: string, saved: SavedOAuthState): Promise<void> {
      await redis.set(`${KEY_PREFIX}${state}`, JSON.stringify(saved), 'EX', OAUTH_STATE_TTL_SEC);
    },
    async take(state: string): Promise<SavedOAuthState | null> {
      const raw = await redis.getdel(`${KEY_PREFIX}${state}`);
      if (raw === null) return null;
      const parsed = savedStateSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    },
  };
}

export type OAuthStateStore = ReturnType<typeof createOAuthStateStore>;
