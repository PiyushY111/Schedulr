/**
 * Atomic sliding-window counter (one round trip). Kept as a TS string rather than a `.lua` file
 * so the API bundle (tsup) needs no loader for it.
 *
 * KEYS[1] counter key (ZSET of request timestamps)
 * ARGV[1] now (ms, from the API's clock so tests can drive time)
 * ARGV[2] window (ms)
 * ARGV[3] limit
 * ARGV[4] unique member for this request
 *
 * Returns { allowed (1|0), remaining, resetMs }. resetMs is when the oldest counted request
 * leaves the window, i.e. when the next request can succeed. Refused requests are not recorded,
 * so a flood cannot extend its own lockout.
 */
export const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
local count = redis.call('ZCARD', key)
local allowed = 0
if count < limit then
  redis.call('ZADD', key, now, ARGV[4])
  count = count + 1
  allowed = 1
end

local reset = window
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
if oldest[2] then
  reset = tonumber(oldest[2]) + window - now
end
redis.call('PEXPIRE', key, window)
return { allowed, limit - count, reset }
`;
