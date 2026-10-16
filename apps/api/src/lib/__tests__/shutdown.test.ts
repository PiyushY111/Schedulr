import { describe, expect, it, vi } from 'vitest';

import { silentLogger } from '../../__tests__/helpers';
import { createLifecycle, gracefulShutdown } from '../shutdown';

function fakeResources(calls: string[]) {
  return {
    server: {
      close: (cb: (err?: Error) => void) => {
        calls.push('server');
        cb();
      },
      closeIdleConnections: () => calls.push('idle'),
    },
    closers: [
      { name: 'queues', close: () => Promise.resolve(void calls.push('queues')) },
      { name: 'redis', close: () => Promise.resolve(void calls.push('redis')) },
      { name: 'prisma', close: () => Promise.resolve(void calls.push('prisma')) },
    ],
  };
}

describe('gracefulShutdown', () => {
  it('marks shutdown first, stops the server, then closes resources in order', async () => {
    const calls: string[] = [];
    const lifecycle = createLifecycle();
    const exit = vi.fn();

    await gracefulShutdown({
      ...fakeResources(calls),
      lifecycle,
      logger: silentLogger,
      timeoutMs: 1000,
      exit,
    });

    expect(lifecycle.isShuttingDown()).toBe(true);
    expect(calls).toEqual(['idle', 'server', 'queues', 'redis', 'prisma']);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('runs only once when signalled twice', async () => {
    const calls: string[] = [];
    const lifecycle = createLifecycle();
    const exit = vi.fn();
    const options = {
      ...fakeResources(calls),
      lifecycle,
      logger: silentLogger,
      timeoutMs: 1000,
      exit,
    };

    await Promise.all([gracefulShutdown(options), gracefulShutdown(options)]);

    expect(calls.filter((call) => call === 'server')).toHaveLength(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('exits 1 when a resource fails to close', async () => {
    const calls: string[] = [];
    const resources = fakeResources(calls);
    const exit = vi.fn();

    await gracefulShutdown({
      ...resources,
      closers: [{ name: 'redis', close: () => Promise.reject(new Error('stuck')) }],
      lifecycle: createLifecycle(),
      logger: silentLogger,
      timeoutMs: 1000,
      exit,
    });

    expect(exit).toHaveBeenCalledWith(1);
  });

  it('forces exit 1 when shutdown takes longer than the timeout', async () => {
    vi.useFakeTimers();
    const exit = vi.fn();
    const hangingServer = { close: () => undefined, closeIdleConnections: () => undefined };

    void gracefulShutdown({
      server: hangingServer,
      closers: [],
      lifecycle: createLifecycle(),
      logger: silentLogger,
      timeoutMs: 1000,
      exit,
    });
    await vi.advanceTimersByTimeAsync(1001);

    expect(exit).toHaveBeenCalledWith(1);
    vi.useRealTimers();
  });
});
