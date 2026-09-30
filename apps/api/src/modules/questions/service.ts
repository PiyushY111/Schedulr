import type { QuestionsBody, QuestionView } from '@scheduler/shared';

import { fieldError, NotFoundError } from '../../lib/errors';

import type { QuestionRepository } from './repository';

const notFound = () => new NotFoundError('Event type not found');

export function createQuestionService(questions: QuestionRepository) {
  return {
    async list(ownerId: string, eventTypeId: string): Promise<QuestionView[]> {
      const list = await questions.list(ownerId, eventTypeId);
      if (list === null) throw notFound();
      return list;
    },

    async replace(
      ownerId: string,
      eventTypeId: string,
      body: QuestionsBody,
    ): Promise<QuestionView[]> {
      const outcome = await questions.replace(ownerId, eventTypeId, body.questions);
      if (outcome.status === 'event-not-found') throw notFound();
      if (outcome.status === 'unknown-question') {
        throw fieldError(
          ['questions', outcome.index, 'id'],
          'This question does not belong to the event type',
        );
      }
      return outcome.questions;
    },
  };
}

export type QuestionService = ReturnType<typeof createQuestionService>;
