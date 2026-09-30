import type { QuestionInput, QuestionType, QuestionView } from '@scheduler/shared';

import type { Database } from '../../lib/db';

const QUESTION_FIELDS = {
  id: true,
  type: true,
  label: true,
  helpText: true,
  options: true,
  required: true,
  position: true,
} as const;

interface Row {
  id: string;
  type: QuestionType;
  label: string;
  helpText: string | null;
  options: string[];
  required: boolean;
  position: number;
}

const viewOf = (row: Row): QuestionView => ({ ...row });

export type ReplaceOutcome =
  | { status: 'ok'; questions: QuestionView[] }
  | { status: 'event-not-found' }
  | { status: 'unknown-question'; index: number };

/** Scoped by owner through the event type; deleted event types behave as missing. */
export function createQuestionRepository(prisma: Database) {
  const ownedEventType = (tx: Pick<Database, 'eventType'>, ownerId: string, eventTypeId: string) =>
    tx.eventType.count({ where: { id: eventTypeId, ownerId, deletedAt: null } });

  const activeOf = async (tx: Pick<Database, 'question'>, eventTypeId: string) =>
    (
      await tx.question.findMany({
        where: { eventTypeId, active: true },
        select: QUESTION_FIELDS,
        orderBy: { position: 'asc' },
      })
    ).map(viewOf);

  return {
    /** Active questions in order, or null when the event type is not the owner's. */
    async list(ownerId: string, eventTypeId: string): Promise<QuestionView[] | null> {
      if ((await ownedEventType(prisma, ownerId, eventTypeId)) === 0) return null;
      return activeOf(prisma, eventTypeId);
    },

    /**
     * Replaces the ordered list in one transaction: update by id, create the rest, deactivate
     * the ones left out (never delete: answers keep pointing at them), rewrite positions.
     */
    replace: (ownerId: string, eventTypeId: string, questions: readonly QuestionInput[]) =>
      prisma.$transaction(async (tx): Promise<ReplaceOutcome> => {
        if ((await ownedEventType(tx, ownerId, eventTypeId)) === 0)
          return { status: 'event-not-found' };
        const existing = new Set(
          (await tx.question.findMany({ where: { eventTypeId }, select: { id: true } })).map(
            (row) => row.id,
          ),
        );
        const unknown = questions.findIndex(
          (question) => question.id !== undefined && !existing.has(question.id),
        );
        if (unknown !== -1) return { status: 'unknown-question', index: unknown };

        const kept = questions.flatMap((question) =>
          question.id === undefined ? [] : [question.id],
        );
        await tx.question.updateMany({
          where: { eventTypeId, id: { notIn: kept } },
          data: { active: false },
        });
        for (const [position, { id, ...fields }] of questions.entries()) {
          const data = {
            type: fields.type,
            label: fields.label,
            helpText: fields.helpText ?? null,
            options: fields.options ?? [],
            required: fields.required ?? false,
            position,
            active: true,
          };
          if (id === undefined) await tx.question.create({ data: { ...data, eventTypeId } });
          else await tx.question.update({ where: { id }, data });
        }
        return { status: 'ok', questions: await activeOf(tx, eventTypeId) };
      }),

    /** For the public event page (M2): active questions of a live event type. */
    publicFor: (eventTypeId: string) => activeOf(prisma, eventTypeId),
  };
}

export type QuestionRepository = ReturnType<typeof createQuestionRepository>;
