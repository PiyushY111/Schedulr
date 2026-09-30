import type { Redis } from 'ioredis';
import { z } from 'zod';

import type { Interval } from '@scheduler/scheduling';

/**
 * Keys (decision D4):
 *   hold:{holdId}            JSON { hostId, sessionId, start, end, eventTypeId }   PX ttl
 *   holds:{hostId}           ZSET member=holdId score=expiresAtMs (range index, pruned on write)
 *   holdsession:{sessionId}  holdId                                              PX ttl
 * The hold key is not host-scoped so a release needs only the hold id and the session.
 */
const holdKey = (holdId: string) => `hold:${holdId}`;
const hostKey = (hostId: string) => `holds:${hostId}`;
const sessionKey = (sessionId: string) => `holdsession:${sessionId}`;

/**
 * Atomic create: prune expired, drop this session's previous hold (one per session), refuse
 * an overlap with another session's live hold or a full host, then store.
 * KEYS: holds:{hostId}, holdsession:{sessionId}
 * ARGV: now, holdId, sessionId, start, end, eventTypeId, ttlMs, maxHolds, hostId
 */
const CREATE_SCRIPT = `
local now = tonumber(ARGV[1])
local start = tonumber(ARGV[4])
local finish = tonumber(ARGV[5])
local ttl = tonumber(ARGV[7])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
local previous = redis.call('GET', KEYS[2])
if previous then
  redis.call('ZREM', KEYS[1], previous)
  redis.call('DEL', 'hold:' .. previous)
end
for _, id in ipairs(redis.call('ZRANGE', KEYS[1], 0, -1)) do
  local raw = redis.call('GET', 'hold:' .. id)
  if raw then
    local hold = cjson.decode(raw)
    if hold.sessionId ~= ARGV[3] and hold.start < finish and start < hold['end'] then
      return 'HELD'
    end
  else
    redis.call('ZREM', KEYS[1], id)
  end
end
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[8]) then
  return 'FULL'
end
local value = cjson.encode({ hostId = ARGV[9], sessionId = ARGV[3], start = start, ['end'] = finish, eventTypeId = ARGV[6] })
redis.call('SET', 'hold:' .. ARGV[2], value, 'PX', ttl)
redis.call('ZADD', KEYS[1], now + ttl, ARGV[2])
redis.call('PEXPIRE', KEYS[1], ttl)
redis.call('SET', KEYS[2], ARGV[2], 'PX', ttl)
return 'OK'`;

/**
 * Atomic release, only by the session that holds it.
 * KEYS: hold:{holdId}   ARGV: holdId, sessionId
 */
const RELEASE_SCRIPT = `
local raw = redis.call('GET', KEYS[1])
if not raw then return 0 end
local hold = cjson.decode(raw)
if hold.sessionId ~= ARGV[2] then return 0 end
redis.call('DEL', KEYS[1])
redis.call('ZREM', 'holds:' .. hold.hostId, ARGV[1])
if redis.call('GET', 'holdsession:' .. ARGV[2]) == ARGV[1] then
  redis.call('DEL', 'holdsession:' .. ARGV[2])
end
return 1`;

const storedSchema = z.object({
  hostId: z.string(),
  sessionId: z.string(),
  start: z.number(),
  end: z.number(),
  eventTypeId: z.string(),
});

export type StoredHold = z.infer<typeof storedSchema> & { holdId: string };
export type CreateOutcome = 'OK' | 'HELD' | 'FULL';

export interface NewHold {
  holdId: string;
  hostId: string;
  sessionId: string;
  eventTypeId: string;
  range: Interval;
}

type HoldRedis = Pick<Redis, 'eval' | 'zrangebyscore' | 'mget'>;

export function createHoldRepository(redis: HoldRedis) {
  return {
    async create(
      hold: NewHold,
      now: number,
      ttlMs: number,
      maxHolds: number,
    ): Promise<CreateOutcome> {
      const result = await redis.eval(
        CREATE_SCRIPT,
        2,
        hostKey(hold.hostId),
        sessionKey(hold.sessionId),
        now,
        hold.holdId,
        hold.sessionId,
        hold.range.start,
        hold.range.end,
        hold.eventTypeId,
        ttlMs,
        maxHolds,
        hold.hostId,
      );
      return result as CreateOutcome;
    },

    /** @returns whether this session's hold existed and is now gone */
    async release(holdId: string, sessionId: string): Promise<boolean> {
      return (await redis.eval(RELEASE_SCRIPT, 1, holdKey(holdId), holdId, sessionId)) === 1;
    },

    /** Live holds of a host (expired members are skipped; the next create prunes them). */
    async active(hostId: string, now: number): Promise<StoredHold[]> {
      const ids = await redis.zrangebyscore(hostKey(hostId), `(${String(now)}`, '+inf');
      if (ids.length === 0) return [];
      const values = await redis.mget(...ids.map(holdKey));
      return ids.flatMap((holdId, index) => {
        const raw = values[index];
        if (raw === null || raw === undefined) return [];
        const parsed = storedSchema.safeParse(JSON.parse(raw));
        return parsed.success ? [{ ...parsed.data, holdId }] : [];
      });
    },
  };
}

export type HoldRepository = ReturnType<typeof createHoldRepository>;
