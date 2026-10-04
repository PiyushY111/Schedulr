import type { Request, RequestHandler, Response } from 'express';
import type { Logger } from 'pino';

import { RateLimitError, ServiceUnavailableError } from '../lib/errors';
import type { ConsumeResult, RateLimiter, RateLimitPolicy } from '../lib/rate-limit/limiter';
import { POLICIES } from '../lib/rate-limit/policies';
import type { PolicyName } from '../lib/rate-limit/policies';
import { hashToken } from '../lib/tokens';

/** One policy bound to the shared limiter: what routes receive. */
export interface PolicyLimiter {
  readonly policy: RateLimitPolicy;
  readonly consume: (identifier: string) => Promise<ConsumeResult>;
}

export const bindPolicy = (limiter: RateLimiter, policy: RateLimitPolicy): PolicyLimiter => ({
  policy,
  consume: (identifier) => limiter.consume(policy, identifier),
});

/** Rate-limit key for an email: hashed, so raw addresses never sit in Redis. */
export const emailKey = (email: string): string => hashToken(email.trim().toLowerCase());

const RATE_LIMITED = Symbol('rateLimited');

/** For the route audit: does this handler enforce a limit? */
export const isRateLimited = (handler: unknown): boolean =>
  typeof handler === 'function' && RATE_LIMITED in handler;

const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000));

/**
 * IETF draft `RateLimit-Policy` / `RateLimit` (structured fields), one entry per policy that ran
 * on the route, e.g. `"auth-login-ip";q=10;w=900` and `"auth-login-ip";r=3;t=42`.
 */
function setHeaders(res: Response, policy: RateLimitPolicy, result: ConsumeResult): void {
  res.append(
    'RateLimit-Policy',
    `"${policy.name}";q=${String(policy.limit)};w=${String(seconds(policy.windowMs))}`,
  );
  res.append(
    'RateLimit',
    `"${policy.name}";r=${String(result.remaining)};t=${String(seconds(result.resetMs))}`,
  );
}

const loggerOf = (req: Request) => req.log as Logger | undefined;

const tooMany = (result: ConsumeResult) => {
  const retryAfterSeconds = seconds(result.resetMs);
  return new RateLimitError('Too many requests', {
    details: { retryAfterSeconds },
    headers: { 'Retry-After': String(retryAfterSeconds) },
  });
};

/**
 * The same rule outside a route (e.g. in a service, after a check that must come first):
 * resolves when allowed, throws 429 over the limit, and applies `onRedisError` on failure.
 */
export async function enforce(limiter: PolicyLimiter, identifier: string): Promise<void> {
  let result: ConsumeResult;
  try {
    result = await limiter.consume(identifier);
  } catch (error) {
    if (limiter.policy.onRedisError === 'open') return;
    throw new ServiceUnavailableError('Please try again in a moment', { cause: error });
  }
  if (!result.allowed) throw tooMany(result);
}

/**
 * Counts the request under `key(req)` before anything else runs (validation errors are not a
 * free pass). Over the limit → 429 `RATE_LIMITED` with `Retry-After`. If Redis cannot answer, the
 * policy decides: `open` lets the request through, `closed` answers 503 (decision D5); both log
 * a `rate_limit.redis_error` line for alerting.
 */
export function rateLimit(limiter: PolicyLimiter, key: (req: Request) => string): RequestHandler {
  const { policy } = limiter;
  const handler: RequestHandler = (req, res, next) => {
    limiter.consume(key(req)).then(
      (result) => {
        setHeaders(res, policy, result);
        if (result.allowed) {
          next();
          return;
        }
        next(tooMany(result));
      },
      (error: unknown) => {
        loggerOf(req)?.warn(
          { err: error, metric: 'rate_limit.redis_error', policy: policy.name },
          `Rate limiter unavailable; failing ${policy.onRedisError}`,
        );
        if (policy.onRedisError === 'open') next();
        else next(new ServiceUnavailableError('Please try again in a moment'));
      },
    );
  };
  return Object.assign(handler, { [RATE_LIMITED]: policy.name });
}

/** Every policy bound to the shared limiter; built once per app (app-services.ts). */
export type RateLimits = Readonly<Record<PolicyName, PolicyLimiter>>;

export function createRateLimits(
  limiter: RateLimiter,
  { slotsPerMinute }: { slotsPerMinute: number },
): RateLimits {
  const policies: Record<PolicyName, RateLimitPolicy> = {
    ...POLICIES,
    publicSlotsIp: { ...POLICIES.publicSlotsIp, limit: slotsPerMinute },
  };
  return Object.fromEntries(
    Object.entries(policies).map(([name, policy]) => [name, bindPolicy(limiter, policy)]),
  ) as unknown as RateLimits;
}
