import { describe, expect, it, vi } from 'vitest';

import { createLifecycle, gracefulWorkerShutdown } from '../shutdown';

import { silentLogger } from './helpers';

describe('gracefulWorkerShutdown', () => {
  it('closes resources in sequence and exits 0', async () => {
    const calls: string[] = [];
    const exit = vi.fn();
    const lifecycle = createLifecycle();

    await gracefulWorkerShutdown({
      closers: [
        { name: 'workers', close: () => Promise.resolve(void calls.push('workers')) },
        { name: 'queues', close: () => Promise.resolve(void calls.push('queues')) },
        { name: 'redis', close: () => Promise.resolve(void calls.push('redis')) },
        { name: 'prisma', close: () => Promise.resolve(void calls.push('prisma')) },
      ],
      lifecycle,
      logger: silentLogger,
      timeoutMs: 1000,
      exit,
    });

    expect(calls).toEqual(['workers', 'queues', 'redis', 'prisma']);
    expect(exit).toHaveBeenCalledWith(0);
    expect(lifecycle.isShuttingDown()).toBe(true);
  });

  it('runs only once when triggered multiple times on the same lifecycle', async () => {
    const calls: string[] = [];
    const exit = vi.fn();
    const lifecycle = createLifecycle();

    const options = {
      closers: [{ name: 'workers', close: () => Promise.resolve(void calls.push('workers')) }],
      lifecycle,
      logger: silentLogger,
      timeoutMs: 1000,
      exit,
    };

    await Promise.all([gracefulWorkerShutdown(options), gracefulWorkerShutdown(options)]);

    expect(calls).toHaveLength(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('works with default lifecycle when lifecycle is not provided', async () => {
    const exit = vi.fn();
    await gracefulWorkerShutdown({
      closers: [],
      logger: silentLogger,
      timeoutMs: 1000,
      exit,
    });
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('exits with 1 when a closer rejects', async () => {
    const exit = vi.fn();
    const lifecycle = createLifecycle();

    await gracefulWorkerShutdown({
      closers: [
        { name: 'stuck-resource', close: () => Promise.reject(new Error('connection hang')) },
      ],
      lifecycle,
      logger: silentLogger,
      timeoutMs: 1000,
      exit,
    });

    expect(exit).toHaveBeenCalledWith(1);
  });

  it('forces exit with 1 when shutdown exceeds timeout', async () => {
    vi.useFakeTimers();
    const exit = vi.fn();
    const lifecycle = createLifecycle();

    const hangingCloser = {
      name: 'hanging',
      close: () => new Promise<never>(() => undefined),
    };

    void gracefulWorkerShutdown({
      closers: [hangingCloser],
      lifecycle,
      logger: silentLogger,
      timeoutMs: 500,
      exit,
    });

    await vi.advanceTimersByTimeAsync(501);

    expect(exit).toHaveBeenCalledWith(1);
    vi.useRealTimers();
  });
});
