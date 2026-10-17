import { EnvValidationError, loadEnv, mailerEnvSchema } from '@scheduler/shared/env';

import { buildMailerDeps } from './deps';

/** Redis and Postgres must answer within this. Generous: a cold start on a small instance is slow. */
const STARTUP_TIMEOUT_MS = 30_000;

function loadEnvOrExit() {
  try {
    return loadEnv(mailerEnvSchema);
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
  const deps = buildMailerDeps(env);
  const { logger } = deps;
  await deps.connect(STARTUP_TIMEOUT_MS);
  deps.startWorker();
  await deps.startDomainJobs();
  // Hosts that cannot receive SMTP (Render) turn the bounce listener off.
  const inboundPort = env.MAILER_INBOUND_ENABLED ? await deps.startListener() : null;
  logger.info(
    { mode: env.MAIL_DELIVERY_MODE, concurrency: env.MAILER_CONCURRENCY, inboundPort },
    inboundPort === null
      ? 'Mailer started: delivering email (bounce listener off)'
      : 'Mailer started: delivering email and listening for bounces',
  );

  let shuttingDown: Promise<void> | undefined;
  const shutdown = () => {
    shuttingDown ??= (async () => {
      logger.info('Mailer shutting down');
      const force = setTimeout(() => {
        logger.error('Mailer shutdown timed out, forcing exit');
        process.exit(1);
      }, env.SHUTDOWN_TIMEOUT_MS);
      force.unref();
      try {
        for (const closer of deps.closers()) await closer.close();
        process.exit(0);
      } catch (error) {
        logger.error({ err: error }, 'Mailer shutdown failed');
        process.exit(1);
      }
    })();
    return shuttingDown;
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ err: reason }, 'Unhandled promise rejection');
    void shutdown();
  });
}

void main().catch((error: unknown) => {
  process.stderr.write(
    `Mailer failed to start: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exit(1);
});
