import { Router } from 'express';

import { apiSuccess } from '@scheduler/shared';

import { ServiceUnavailableError } from '../../lib/errors';

import type { HealthService } from './service';

/** Liveness (`/health`, no dependencies) and readiness (`/ready`, DB + Redis) at the root, not under /api/v1. */
export function healthRoutes(service: HealthService): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.json(apiSuccess({ status: 'ok' }));
  });

  router.get('/ready', async (_req, res) => {
    const readiness = await service.readiness();
    if (readiness.ready) {
      res.json(apiSuccess(readiness.checks));
      return;
    }
    const details = 'shuttingDown' in readiness ? { shuttingDown: true } : readiness.checks;
    throw new ServiceUnavailableError('Not ready', { details, expose: true });
  });

  return router;
}
