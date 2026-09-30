import { z } from 'zod';

export const QUESTION_TYPES = [
  'SHORT_TEXT',
  'LONG_TEXT',
  'EMAIL',
  'PHONE',
  'SINGLE_SELECT',
  'MULTI_SELECT',
  'CHECKBOX',
  'NUMBER',
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const MAX_QUESTIONS = 20;
export const MAX_OPTIONS = 50;
const SELECTS = new Set<QuestionType>(['SINGLE_SELECT', 'MULTI_SELECT']);
export const isSelect = (type: QuestionType): boolean => SELECTS.has(type);

const option = z
  .string()
  .trim()
  .min(1, 'Options cannot be empty')
  .max(200, 'Use at most 200 characters');

/** One question as the owner edits it; `id` is set for questions that already exist. */
export const questionInputSchema = z
  .strictObject({
    id: z.uuid().optional(),
    type: z.enum(QUESTION_TYPES),
    label: z.string().trim().min(1, 'Add a question').max(200, 'Use at most 200 characters'),
    helpText: z.string().trim().max(500, 'Use at most 500 characters').nullable().optional(),
    options: z
      .array(option)
      .max(MAX_OPTIONS, `Use at most ${String(MAX_OPTIONS)} options`)
      .default([]),
    required: z.boolean().default(false),
  })
  .superRefine((question, ctx) => {
    if (isSelect(question.type)) {
      if (question.options.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: 'Add at least one option' });
      }
      const seen = new Set<string>();
      question.options.forEach((value, index) => {
        if (seen.has(value))
          ctx.addIssue({
            code: 'custom',
            path: ['options', index],
            message: 'Each option can appear once',
          });
        seen.add(value);
      });
    } else if (question.options.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'Only choice questions have options',
      });
    }
  });

/** PUT body: the whole ordered list (up to 20); ids appear once. */
export const questionsBodySchema = z
  .strictObject({
    questions: z
      .array(questionInputSchema)
      .max(MAX_QUESTIONS, `Use at most ${String(MAX_QUESTIONS)} questions`),
  })
  .superRefine(({ questions }, ctx) => {
    const seen = new Set<string>();
    questions.forEach((question, index) => {
      if (question.id === undefined) return;
      if (seen.has(question.id))
        ctx.addIssue({
          code: 'custom',
          path: ['questions', index, 'id'],
          message: 'Each question can appear once',
        });
      seen.add(question.id);
    });
  });

export type QuestionInput = z.input<typeof questionInputSchema>;
export type QuestionsBody = z.output<typeof questionsBodySchema>;

/** A question as the booking page sees it (M2). */
export interface PublicQuestion {
  id: string;
  type: QuestionType;
  label: string;
  helpText: string | null;
  options: string[];
  required: boolean;
}

/** A question as the owner sees it. */
export interface QuestionView extends PublicQuestion {
  position: number;
}
