import express from 'express';
import type { Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';

import type { AppDeps } from './app-deps';
import { BULL_BOARD_PATH, bullBoardRouter } from './lib/bull-board';
import { cors } from './middleware/cors';
import { errorHandler } from './middleware/error-handler';
import { notFound } from './middleware/not-found';
import { requestId } from './middleware/request-id';
import { createHealthRepository } from './modules/health/repository';
import { healthRoutes } from './modules/health/routes';
import { createHealthService } from './modules/health/service';
import { apiRoutes } from './routes';

const JSON_BODY_LIMIT = '100kb';

export type { AppDeps } from './app-deps';

/** Builds the Express app without listening, so tests can drive it with Supertest. */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(requestId());
  app.use(pinoHttp({ logger: deps.logger, genReqId: (req) => (req as express.Request).requestId }));
  app.use(helmet());
  app.use(cors(deps.env.CORS_ORIGINS));
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  const health = createHealthService({
    repository: createHealthRepository(deps.prisma),
    redis: deps.redis,
    lifecycle: deps.lifecycle,
  });
  app.use(healthRoutes(health));
  app.use('/api/v1', apiRoutes(deps));
  if (deps.env.BULL_BOARD_ENABLED) app.use(BULL_BOARD_PATH, bullBoardRouter(deps.queues));

  app.use(notFound);
  app.use(errorHandler(deps.logger));
  return app;
}
