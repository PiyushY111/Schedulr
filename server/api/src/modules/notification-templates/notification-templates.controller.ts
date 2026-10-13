import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type {
  NotificationTrigger,
  TemplatePreviewRequest,
  TemplateScopeQuery,
  TemplateSlot,
  TemplateUpsert,
} from '@scheduler/shared';

import { authOf } from '../../lib/request';

import type { NotificationTemplateService } from './notification-templates.service';

export function createNotificationTemplatesController(templates: NotificationTemplateService) {
  const overview: RequestHandler = async (req, res) => {
    const query = req.valid.query as TemplateScopeQuery;
    res.json(apiSuccess(await templates.overview(authOf(req).userId, query)));
  };

  const defaults: RequestHandler = (req, res) => {
    res.json(apiSuccess(templates.defaults(req.valid.params as TemplateSlot)));
  };

  const variables: RequestHandler = async (req, res) => {
    const { trigger } = req.valid.params as { trigger: NotificationTrigger };
    const query = req.valid.query as TemplateScopeQuery;
    res.json(apiSuccess(await templates.variables(authOf(req).userId, trigger, query)));
  };

  const save: RequestHandler = async (req, res) => {
    const view = await templates.save(
      authOf(req).userId,
      req.valid.params as TemplateSlot,
      req.valid.query as TemplateScopeQuery,
      req.valid.body as TemplateUpsert,
    );
    res.json(apiSuccess(view));
  };

  const reset: RequestHandler = async (req, res) => {
    await templates.reset(
      authOf(req).userId,
      req.valid.params as TemplateSlot,
      req.valid.query as TemplateScopeQuery,
    );
    res.status(204).end();
  };

  const preview: RequestHandler = async (req, res) => {
    const body = req.valid.body as TemplatePreviewRequest;
    res.json(apiSuccess(await templates.preview(authOf(req).userId, body)));
  };

  return { overview, defaults, variables, save, reset, preview };
}

export type NotificationTemplatesController = ReturnType<
  typeof createNotificationTemplatesController
>;
