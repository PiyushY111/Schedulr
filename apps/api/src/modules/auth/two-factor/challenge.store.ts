import type { Redis } from 'ioredis';

import { generateToken, hashToken } from '../../../lib/tokens';

/** F01 D4: the pending-2FA step after the password (or Google) lives 5 minutes. */
export const CHALLENGE_TTL_SEC = 5 * 60;
/** A started setup (secret shown, not yet confirmed) lives 10 minutes. */
export const SETUP_TTL_SEC = 10 * 60;

const CHALLENGE_PREFIX = '2fa:challenge:';
const SETUP_PREFIX = '2fa:setup:';

export interface Challenge {
  userId: string;
  failures: number;
}

/** HINCRBY only on a live challenge: a failure never revives an expired or finished one. */
const INCR_IF_EXISTS = `
if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
return redis.call('HINCRBY', KEYS[1], 'failures', 1)`;

/**
 * Redis state for F01. A challenge is a separate short-lived record keyed by the hash of its
 * cookie token (D4: never a flag on a real session). A pending setup holds the new secret,
 * already encrypted, so the database only ever sees a confirmed one.
 */
export function createTwoFactorStore(redis: Redis) {
  const challengeKey = (token: string) => `${CHALLENGE_PREFIX}${hashToken(token)}`;
  const setupKey = (userId: string) => `${SETUP_PREFIX}${userId}`;

  return {
    async createChallenge(userId: string): Promise<string> {
      const token = generateToken();
      await redis
        .multi()
        .hset(challengeKey(token), { userId, failures: 0 })
        .expire(challengeKey(token), CHALLENGE_TTL_SEC)
        .exec();
      return token;
    },

    async getChallenge(token: string): Promise<Challenge | null> {
      const fields = await redis.hgetall(challengeKey(token));
      if (fields.userId === undefined) return null;
      return { userId: fields.userId, failures: Number(fields.failures ?? 0) };
    },

    /** The failure count after this one; 0 when the challenge is gone. */
    async recordChallengeFailure(token: string): Promise<number> {
      return Number(await redis.eval(INCR_IF_EXISTS, 1, challengeKey(token)));
    },

    /** Ends the challenge. True for exactly one caller, so it can only become one session. */
    async finishChallenge(token: string): Promise<boolean> {
      return (await redis.del(challengeKey(token))) === 1;
    },

    async saveSetup(userId: string, secretEncrypted: string): Promise<void> {
      await redis.set(setupKey(userId), secretEncrypted, 'EX', SETUP_TTL_SEC);
    },

    getSetup: (userId: string): Promise<string | null> => redis.get(setupKey(userId)),

    async clearSetup(userId: string): Promise<void> {
      await redis.del(setupKey(userId));
    },
  };
}

export type TwoFactorStore = ReturnType<typeof createTwoFactorStore>;
