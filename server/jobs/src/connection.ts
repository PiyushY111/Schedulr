import { Redis } from 'ioredis';

export type ConnectionRole = 'producer' | 'worker';

/**
 * Workers use blocking commands, so BullMQ requires `maxRetriesPerRequest: null`.
 * Producers (API request paths) fail fast instead of queueing commands while Redis is down.
 * Connections are lazy: BullMQ connects on first use; call `connect()` to fail at startup.
 */
export function createRedisConnection(
  url: string,
  role: ConnectionRole,
  name: string = role,
): Redis {
  const roleOptions =
    role === 'worker'
      ? { maxRetriesPerRequest: null }
      : { maxRetriesPerRequest: 1, enableOfflineQueue: false };

  return new Redis(url, {
    ...roleOptions,
    lazyConnect: true,
    connectionName: `scheduler:${name}`,
  });
}

/**
 * Resolves once the connection is ready, whatever state it is in: lazy and unstarted,
 * already connecting (BullMQ queues start it), or ready. Rejects after `timeoutMs`.
 */
export async function waitForRedis(redis: Redis, timeoutMs: number): Promise<void> {
  if (redis.status === 'ready') return;
  if (redis.status === 'wait') void redis.connect().catch(() => undefined);

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Redis not ready after ${String(timeoutMs)} ms (status: ${redis.status})`));
    }, timeoutMs);
    const onReady = () => {
      cleanup();
      resolve();
    };
    function cleanup() {
      clearTimeout(timer);
      redis.off('ready', onReady);
    }
    redis.on('ready', onReady);
  });
}
