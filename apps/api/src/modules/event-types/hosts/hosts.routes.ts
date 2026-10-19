import { Router } from 'express';

import { apiSuccess, eventHostsUpdateSchema } from '@scheduler/shared';
import type { EventHostsUpdate } from '@scheduler/shared';

import { authOf, idParam } from '../../../lib/request';
import { validate } from '../../../middleware/validate';

import type { HostsService } from './hosts.service';

/** Phase 13 M2: `/event-types/:id/hosts` (mounted behind requireOwner). */
export function eventHostsRoutes(hosts: HostsService): Router {
  const router = Router();
  router.get('/:id/hosts', async (req, res) => {
    res.json(apiSuccess({ hosts: await hosts.get(authOf(req).userId, idParam(req)) }));
  });
  router.put('/:id/hosts', validate({ body: eventHostsUpdateSchema }), async (req, res) => {
    const body = req.valid.body as EventHostsUpdate;
    res.json(apiSuccess({ hosts: await hosts.replace(authOf(req).userId, idParam(req), body) }));
  });
  // Phase 13 M3: round robin counts only bookings from now on (404 for other kinds).
  router.post('/:id/hosts/reset-fairness', async (req, res) => {
    await hosts.resetFairness(authOf(req).userId, idParam(req));
    res.status(204).end();
  });
  return router;
}
