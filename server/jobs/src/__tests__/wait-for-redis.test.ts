import { EventEmitter } from 'node:events';

import type { Redis } from 'ioredis';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { waitForRedis } from '../connection';

// State-machine tests with a stand-in client; server/api covers waitForRedis against a real Redis.
class FakeRedis extends EventEmitter {
  constructor(public status: string) {
    super();
  }

  connect = vi.fn(() => Promise.resolve());

  becomeReady(): void {
    this.status = 'ready';
    this.emit('ready');
  }
}

const asRedis = (fake: FakeRedis) => fake as unknown as Redis;

afterEach(() => {
  vi.useRealTimers();
});

describe('waitForRedis', () => {
  it('returns immediately without connecting when already ready', async () => {
    const redis = new FakeRedis('ready');

    await waitForRedis(asRedis(redis), 10);

    expect(redis.connect).not.toHaveBeenCalled();
  });

  it('starts a lazy connection and resolves once it is ready', async () => {
    const redis = new FakeRedis('wait');

    const waiting = waitForRedis(asRedis(redis), 1000);
    redis.becomeReady();

    await expect(waiting).resolves.toBeUndefined();
    expect(redis.connect).toHaveBeenCalledOnce();
    expect(redis.listenerCount('ready')).toBe(0);
  });

  it('does not call connect again when a connection is already in progress', async () => {
    const redis = new FakeRedis('connecting');

    const waiting = waitForRedis(asRedis(redis), 1000);
    redis.becomeReady();

    await expect(waiting).resolves.toBeUndefined();
    expect(redis.connect).not.toHaveBeenCalled();
  });

  it('ignores a rejected connect and still honours the timeout', async () => {
    vi.useFakeTimers();
    const redis = new FakeRedis('wait');
    redis.connect.mockRejectedValueOnce(new Error('ECONNREFUSED'));

    const waiting = waitForRedis(asRedis(redis), 300);
    const assertion = expect(waiting).rejects.toThrow(
      'Redis not ready after 300 ms (status: wait)',
    );
    await vi.advanceTimersByTimeAsync(300);

    await assertion;
    expect(redis.listenerCount('ready')).toBe(0);
  });
});
