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

export interface ClosableServer {
  close(callback: (error?: Error) => void): unknown;
  closeIdleConnections(): void;
}

export interface Closer {
  name: string;
  close(): Promise<unknown>;
}

export interface ShutdownOptions {
  server: ClosableServer;
  /** Closed in order after the server stops accepting requests. */
  closers: readonly Closer[];
  lifecycle: MutableLifecycle;
  logger: Logger;
  timeoutMs: number;
  exit: (code: number) => void;
}

const inFlight = new WeakMap<MutableLifecycle, Promise<void>>();

/** Stops accepting requests, lets in-flight ones finish, closes resources; forces exit after the timeout. */
export function gracefulShutdown(options: ShutdownOptions): Promise<void> {
  const running = inFlight.get(options.lifecycle);
  if (running) return running;
  const shutdown = runShutdown(options);
  inFlight.set(options.lifecycle, shutdown);
  return shutdown;
}

async function runShutdown({
  server,
  closers,
  lifecycle,
  logger,
  timeoutMs,
  exit,
}: ShutdownOptions) {
  lifecycle.markShuttingDown();
  logger.info('Shutting down');
  const forceExit = setTimeout(() => {
    logger.error({ timeoutMs }, 'Shutdown timed out, forcing exit');
    exit(1);
  }, timeoutMs);
  forceExit.unref();

  try {
    server.closeIdleConnections();
    await new Promise<void>((resolve, reject) => {
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
    for (const closer of closers) {
      await closer.close();
      logger.debug({ resource: closer.name }, 'Closed');
    }
    clearTimeout(forceExit);
    logger.info('Shutdown complete');
    exit(0);
  } catch (error) {
    clearTimeout(forceExit);
    logger.error({ err: error }, 'Shutdown failed');
    exit(1);
  }
}
