import type { PublicQuestion, QuestionsBody, QuestionType, QuestionView } from '@scheduler/shared';

/** A question while the owner edits the list; `key` is local (new questions have no id yet). */
export interface QuestionDraft {
  key: string;
  id?: string;
  type: QuestionType;
  label: string;
  helpText: string | null;
  options: string[];
  required: boolean;
}

export const TYPE_LABELS: Record<QuestionType, string> = {
  SHORT_TEXT: 'Short text',
  LONG_TEXT: 'Long text',
  EMAIL: 'Email',
  PHONE: 'Phone number',
  SINGLE_SELECT: 'Single choice',
  MULTI_SELECT: 'Multiple choice',
  CHECKBOX: 'Checkbox',
  NUMBER: 'Number',
};

export const draftOf = (question: QuestionView): QuestionDraft => ({
  key: question.id,
  id: question.id,
  type: question.type,
  label: question.label,
  helpText: question.helpText,
  options: question.options,
  required: question.required,
});

/** The PUT body entry: ids only for questions that already exist. */
export const inputOf = ({
  id,
  type,
  label,
  helpText,
  options,
  required,
}: QuestionDraft): QuestionsBody['questions'][number] => ({
  ...(id === undefined ? {} : { id }),
  type,
  label,
  helpText,
  options,
  required,
});

/** For the live preview: the same component the invitee sees. */
export const previewOf = (draft: QuestionDraft): PublicQuestion => ({
  id: draft.key,
  type: draft.type,
  label: draft.label,
  helpText: draft.helpText,
  options: draft.options,
  required: draft.required,
});
