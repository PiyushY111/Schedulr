import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { GlobalRule, GlobalRuleCreate, GlobalRulePatch } from '@scheduler/shared';

import { authOf, idParam } from '../../lib/request';

import type { GlobalRuleService } from './global-rules.service';

export function createGlobalRulesController(rules: GlobalRuleService) {
  const list: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await rules.list(authOf(req).userId)));
  };

  const create: RequestHandler = async (req, res) => {
    const body = req.valid.body as GlobalRuleCreate;
    res.status(201).json(apiSuccess(await rules.create(authOf(req).userId, body)));
  };

  const update: RequestHandler = async (req, res) => {
    const body = req.valid.body as GlobalRulePatch;
    res.json(apiSuccess(await rules.update(authOf(req).userId, idParam(req), body)));
  };

  const remove: RequestHandler = async (req, res) => {
    await rules.remove(authOf(req).userId, idParam(req));
    res.status(204).end();
  };

  const preview: RequestHandler = async (req, res) => {
    const body = req.valid.body as GlobalRule;
    res.json(apiSuccess(await rules.preview(authOf(req).userId, body)));
  };

  return { list, create, update, remove, preview };
}

export type GlobalRulesController = ReturnType<typeof createGlobalRulesController>;
