import type { RequestHandler } from 'express';

import { apiSuccess } from '@scheduler/shared';
import type { QuestionsBody } from '@scheduler/shared';

import { authOf, idParam } from '../../lib/request';

import type { QuestionService } from './service';

export function createQuestionsController(questions: QuestionService) {
  const list: RequestHandler = async (req, res) => {
    res.json(apiSuccess(await questions.list(authOf(req).userId, idParam(req))));
  };

  const replace: RequestHandler = async (req, res) => {
    const { userId } = authOf(req);
    res.json(
      apiSuccess(await questions.replace(userId, idParam(req), req.valid.body as QuestionsBody)),
    );
  };

  return { list, replace };
}

export type QuestionsController = ReturnType<typeof createQuestionsController>;
