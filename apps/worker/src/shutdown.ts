import type { Logger } from 'pino';

export interface Lifecycle {
  isShuttingDown(): boolean;
}

export interface MutableLifecycle extends Lifecycle {
  markShuttingDown(): void;
}

export function createLifecycle(): MutableLifecycle {
  let shuttingDown = false;
  return {
    isShuttingDown: () => shuttingDown,
    markShuttingDown: () => {
      shuttingDown = true;
    },
  };
}

export interface Closer {
  name: string;
  close(): Promise<unknown>;
}

export interface WorkerShutdownOptions {
  closers: readonly Closer[];
  lifecycle?: MutableLifecycle;
  logger: Logger;
  timeoutMs: number;
  exit: (code: number) => void;
}

const defaultLifecycle = createLifecycle();
const inFlight = new WeakMap<MutableLifecycle, Promise<void>>();

/**
 * Gracefully shuts down workers and backing connections.
 * First closes workers (allowing in-flight jobs to finish), then queues, Redis, and Prisma.
 */
export function gracefulWorkerShutdown(options: WorkerShutdownOptions): Promise<void> {
  const lifecycle = options.lifecycle ?? defaultLifecycle;
  const running = inFlight.get(lifecycle);
  if (running) return running;
  const shutdown = runShutdown(options, lifecycle);
  inFlight.set(lifecycle, shutdown);
  return shutdown;
}

async function runShutdown(
  { closers, logger, timeoutMs, exit }: WorkerShutdownOptions,
  lifecycle: MutableLifecycle,
) {
  lifecycle.markShuttingDown();
  logger.info('Worker shutting down');
  const forceExit = setTimeout(() => {
    logger.error({ timeoutMs }, 'Shutdown timed out, forcing exit');
    exit(1);
  }, timeoutMs);
  forceExit.unref();

  try {
    for (const closer of closers) {
      logger.debug({ resource: closer.name }, 'Closing resource');
      await closer.close();
      logger.debug({ resource: closer.name }, 'Closed resource');
    }
    clearTimeout(forceExit);
    logger.info('Worker shutdown complete');
    exit(0);
  } catch (error) {
    clearTimeout(forceExit);
    logger.error({ err: error }, 'Worker shutdown failed');
    exit(1);
  }
}
