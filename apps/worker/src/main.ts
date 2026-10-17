import { EnvValidationError, loadEnv, workerEnvSchema } from '@scheduler/shared/env';

import { buildWorkerDeps } from './deps';
import { gracefulWorkerShutdown } from './shutdown';

/** Redis and Postgres must answer within this. Generous: a cold start on a small instance is slow. */
const STARTUP_TIMEOUT_MS = 30_000;

function loadEnvOrExit() {
  try {
    return loadEnv(workerEnvSchema);
  } catch (error) {
    if (error instanceof EnvValidationError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }
}

async function main(): Promise<void> {
  const env = loadEnvOrExit();
  const deps = buildWorkerDeps(env);
  const { logger } = deps;

  // Fail at startup if dependencies are unreachable
  await deps.connect(STARTUP_TIMEOUT_MS);

  await deps.startSchedulers();

  logger.info(
    {
      queues: Array.from(deps.workers.keys()),
      concurrency: env.WORKER_CONCURRENCY,
    },
    'Worker service started and listening for jobs',
  );

  const shutdown = () =>
    gracefulWorkerShutdown({
      closers: deps.closers,
      logger,
      timeoutMs: env.SHUTDOWN_TIMEOUT_MS,
      exit: (code) => process.exit(code),
    });

  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ err: reason }, 'Unhandled promise rejection');
    void shutdown().finally(() => process.exit(1));
  });
  process.on('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'Uncaught exception');
    void shutdown().finally(() => process.exit(1));
  });
}

void main().catch((error: unknown) => {
  process.stderr.write(
    `Worker failed to start: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
