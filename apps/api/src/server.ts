import { waitForRedis } from '@scheduler/jobs';
import { apiEnvSchema, EnvValidationError, loadEnv } from '@scheduler/shared/env';

import { createApp } from './app';
import { buildDeps } from './deps';
import { createLifecycle, gracefulShutdown } from './lib/shutdown';

/** Redis and Postgres must answer within this. Generous: a cold start on a small instance is slow. */
const STARTUP_TIMEOUT_MS = 30_000;

function loadEnvOrExit() {
  try {
    return loadEnv(apiEnvSchema);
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
  const deps = buildDeps(env);
  const { logger } = deps;
  const lifecycle = createLifecycle();

  // Fail at startup, not on the first request, if a dependency is unreachable.
  await Promise.all([waitForRedis(deps.redis, STARTUP_TIMEOUT_MS), deps.prisma.$connect()]);

  const app = createApp({ ...deps, env, lifecycle });
  const server = app.listen(env.API_PORT, () => {
    logger.info({ port: env.API_PORT }, 'API listening');
  });

  const shutdown = () =>
    gracefulShutdown({
      server,
      closers: deps.closers,
      lifecycle,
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
    `API failed to start: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
