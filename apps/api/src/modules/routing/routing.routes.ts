import { Router } from 'express';
import type { RequestHandler } from 'express';

import {
  routingFieldsUpdateSchema,
  routingFormCreateSchema,
  routingFormPatchSchema,
  routingRuleCreateSchema,
  routingRuleOrderSchema,
  routingRulePatchSchema,
  routingTestSchema,
} from '@scheduler/routing';
import type {
  RoutingField,
  RoutingFormCreate,
  RoutingFormPatch,
  RoutingRuleCreate,
  RoutingRulePatch,
} from '@scheduler/routing';
import { apiSuccess } from '@scheduler/shared';

import { clientIp, ipKey } from '../../lib/ip';
import { authOf, idParam } from '../../lib/request';
import { rateLimit } from '../../middleware/rate-limit';
import type { PolicyLimiter } from '../../middleware/rate-limit';
import { validate } from '../../middleware/validate';

import type { PublicRoutingService } from './public-routing.service';
import type { RoutingService } from './routing.service';

/** Phase 13 M4: `/routing-forms` (owner only, mounted behind requireOwner). */
export function routingFormsRoutes(routing: RoutingService): Router {
  const router = Router();
  const owner = (req: Parameters<RequestHandler>[0]) => authOf(req).userId;
  const ruleId = (req: Parameters<RequestHandler>[0]) => idParam(req, 'ruleId');

  router.get('/', async (req, res) => {
    res.json(apiSuccess(await routing.list(owner(req))));
  });
  router.post('/', validate({ body: routingFormCreateSchema }), async (req, res) => {
    const body = req.valid.body as RoutingFormCreate & { fields: RoutingField[] };
    res.status(201).json(apiSuccess(await routing.create(owner(req), body)));
  });
  router.get('/:id', async (req, res) => {
    res.json(apiSuccess(await routing.view(owner(req), idParam(req))));
  });
  router.patch('/:id', validate({ body: routingFormPatchSchema }), async (req, res) => {
    const body = req.valid.body as RoutingFormPatch;
    res.json(apiSuccess(await routing.patch(owner(req), idParam(req), body)));
  });
  router.delete('/:id', async (req, res) => {
    await routing.remove(owner(req), idParam(req));
    res.status(204).end();
  });
  router.put('/:id/fields', validate({ body: routingFieldsUpdateSchema }), async (req, res) => {
    const { fields } = req.valid.body as { fields: RoutingField[] };
    res.json(apiSuccess(await routing.setFields(owner(req), idParam(req), fields)));
  });
  router.post('/:id/rules', validate({ body: routingRuleCreateSchema }), async (req, res) => {
    const body = req.valid.body as RoutingRuleCreate;
    res.status(201).json(apiSuccess(await routing.addRule(owner(req), idParam(req), body)));
  });
  // Before `/:id/rules/:ruleId` so `order` is never read as a rule id.
  router.put('/:id/rules/order', validate({ body: routingRuleOrderSchema }), async (req, res) => {
    const { ids } = req.valid.body as { ids: string[] };
    res.json(apiSuccess(await routing.reorder(owner(req), idParam(req), ids)));
  });
  router.patch(
    '/:id/rules/:ruleId',
    validate({ body: routingRulePatchSchema }),
    async (req, res) => {
      const body = req.valid.body as RoutingRulePatch;
      res.json(apiSuccess(await routing.patchRule(owner(req), idParam(req), ruleId(req), body)));
    },
  );
  router.delete('/:id/rules/:ruleId', async (req, res) => {
    res.json(apiSuccess(await routing.deleteRule(owner(req), idParam(req), ruleId(req))));
  });
  router.post('/:id/test', validate({ body: routingTestSchema }), async (req, res) => {
    const { answers } = req.valid.body as { answers: Record<string, unknown> };
    res.json(apiSuccess(await routing.test(owner(req), idParam(req), answers)));
  });
  router.get('/:id/stats', async (req, res) => {
    res.json(apiSuccess(await routing.stats(owner(req), idParam(req))));
  });
  router.get('/:id/submissions.csv', async (req, res) => {
    const { slug, body } = await routing.csv(owner(req), idParam(req));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="routing-${slug}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(body);
  });
  return router;
}

export interface PublicRoutingLimiters {
  view: PolicyLimiter;
  submit: PolicyLimiter;
}

const params = (req: Parameters<RequestHandler>[0]) => {
  const { username, formSlug } = req.params;
  return {
    username: typeof username === 'string' ? username : '',
    slug: typeof formSlug === 'string' ? formSlug : '',
  };
};

/**
 * Phase 13 M4: `/public/routing/:username/:formSlug`. Mounted before the `/:username/…` booking
 * routes (`routing` is a reserved username). Submitting is rate-limited per IP and bot-checked.
 */
export function publicRoutingRoutes(
  routing: PublicRoutingService,
  limiters: PublicRoutingLimiters,
): Router {
  const router = Router();
  router.get('/routing/:username/:formSlug', rateLimit(limiters.view, ipKey), async (req, res) => {
    const { username, slug } = params(req);
    res.setHeader('Cache-Control', 'no-store');
    res.json(apiSuccess(await routing.page(username, slug)));
  });
  router.post(
    '/routing/:username/:formSlug',
    rateLimit(limiters.submit, ipKey),
    async (req, res) => {
      const { username, slug } = params(req);
      const body: unknown = req.body;
      const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
      // `bot` travels beside the strict body (like sign-up and booking).
      const { bot, ...rest } = isObject ? (body as Record<string, unknown>) : {};
      const target = await routing.submit({
        username,
        slug,
        body: isObject ? rest : body,
        bot,
        ip: clientIp(req),
      });
      res.json(apiSuccess({ target }));
    },
  );
  return router;
}
