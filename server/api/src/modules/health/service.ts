import type { Redis } from 'ioredis';

import type { Lifecycle } from '../../lib/shutdown';

import type { HealthRepository } from './repository';

export const READINESS_CHECK_TIMEOUT_MS = 1000;

export type CheckStatus = 'ok' | 'fail';

export type Readiness =
  | { ready: true; checks: { db: 'ok'; redis: 'ok' } }
  | { ready: false; shuttingDown: true }
  | { ready: false; checks: { db: CheckStatus; redis: CheckStatus } };

async function check(probe: () => Promise<unknown>, timeoutMs: number): Promise<CheckStatus> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('timeout'));
    }, timeoutMs);
  });
  try {
    await Promise.race([probe(), timeout]);
    return 'ok';
  } catch {
    return 'fail';
  } finally {
    clearTimeout(timer);
  }
}

export interface HealthServiceDeps {
  repository: HealthRepository;
  redis: Pick<Redis, 'ping'>;
  lifecycle: Lifecycle;
  timeoutMs?: number;
}

export function createHealthService({
  repository,
  redis,
  lifecycle,
  timeoutMs = READINESS_CHECK_TIMEOUT_MS,
}: HealthServiceDeps) {
  return {
    async readiness(): Promise<Readiness> {
      if (lifecycle.isShuttingDown()) return { ready: false, shuttingDown: true };
      const [db, cache] = await Promise.all([
        check(() => repository.pingDatabase(), timeoutMs),
        check(() => redis.ping(), timeoutMs),
      ]);
      if (db === 'ok' && cache === 'ok') return { ready: true, checks: { db, redis: cache } };
      return { ready: false, checks: { db, redis: cache } };
    },
  };
}

export type HealthService = ReturnType<typeof createHealthService>;
