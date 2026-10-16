import * as React from 'react';

import { isSelect, QUESTION_TYPES, questionInputSchema } from '@scheduler/shared';
import type { QuestionType } from '@scheduler/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from '@scheduler/ui';

import { TYPE_LABELS } from '../model.ts';
import type { QuestionDraft } from '../model.ts';

interface QuestionEditorProps {
  /** The question being edited, or a fresh one to add. */
  draft: QuestionDraft | undefined;
  onClose: () => void;
  onSave: (draft: QuestionDraft) => void;
}

const selectClass =
  'native-select flex h-10 w-full rounded-lg border border-input bg-card pl-3 pr-10 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

type Errors = Partial<Record<'label' | 'helpText' | 'options', string>>;

function EditorBody({ draft, onClose, onSave }: QuestionEditorProps & { draft: QuestionDraft }) {
  const [type, setType] = React.useState<QuestionType>(draft.type);
  const [label, setLabel] = React.useState(draft.label);
  const [helpText, setHelpText] = React.useState(draft.helpText ?? '');
  const [required, setRequired] = React.useState(draft.required);
  const [options, setOptions] = React.useState(draft.options.join('\n'));
  const [errors, setErrors] = React.useState<Errors>({});
  const choices = isSelect(type);

  const save = () => {
    const optionList = choices
      ? options
          .split('\n')
          .map((option) => option.trim())
          .filter((option) => option !== '')
      : [];
    const candidate = {
      type,
      label,
      helpText: helpText.trim() === '' ? null : helpText,
      options: optionList,
      required,
    };
    const parsed = questionInputSchema.safeParse(candidate);
    if (!parsed.success) {
      const found: Errors = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0] as keyof Errors;
        found[field] ??= issue.message;
      }
      setErrors(found);
      return;
    }
    onSave({
      ...draft,
      type: parsed.data.type,
      label: parsed.data.label,
      helpText: parsed.data.helpText ?? null,
      options: parsed.data.options,
      required: parsed.data.required,
    });
  };

  const described = (field: keyof Errors) =>
    errors[field] ? { 'aria-invalid': true, 'aria-describedby': `question-${field}-error` } : {};
  const errorOf = (field: keyof Errors) =>
    errors[field] && (
      <p id={`question-${field}-error`} className="text-sm text-destructive">
        {errors[field]}
      </p>
    );

  return (
    <>
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="question-type">Answer type</Label>
          <select
            id="question-type"
            className={selectClass}
            value={type}
            onChange={(event) => {
              setType(event.target.value as QuestionType);
            }}
          >
            {QUESTION_TYPES.map((value) => (
              <option key={value} value={value}>
                {TYPE_LABELS[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="question-label">Question</Label>
          <Input
            id="question-label"
            value={label}
            onChange={(event) => {
              setLabel(event.target.value);
            }}
            {...described('label')}
          />
          {errorOf('label')}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="question-help">Help text</Label>
          <Input
            id="question-help"
            value={helpText}
            onChange={(event) => {
              setHelpText(event.target.value);
            }}
            {...described('helpText')}
          />
          {errorOf('helpText')}
        </div>
        {choices && (
          <div className="space-y-1.5">
            <Label htmlFor="question-options">Options (one per line)</Label>
            <Textarea
              id="question-options"
              value={options}
              onChange={(event) => {
                setOptions(event.target.value);
              }}
              {...described('options')}
            />
            {errorOf('options')}
          </div>
        )}
        <div className="flex items-center gap-2">
          <input
            id="question-required"
            type="checkbox"
            className="h-4 w-4"
            checked={required}
            onChange={(event) => {
              setRequired(event.target.checked);
            }}
          />
          <Label htmlFor="question-required">Required</Label>
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" onClick={save}>
          Done
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * Add or edit one question. No `<form>`: the dialog renders inside the event editor's form in
 * React's tree, and a nested submit would save the event type.
 */
export function QuestionEditor({ draft, onClose, onSave }: QuestionEditorProps) {
  return (
    <Dialog
      open={draft !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{draft?.label ? 'Edit question' : 'Add a question'}</DialogTitle>
          <DialogDescription>Invitees answer it on the booking form.</DialogDescription>
        </DialogHeader>
        {draft && <EditorBody key={draft.key} draft={draft} onClose={onClose} onSave={onSave} />}
      </DialogContent>
    </Dialog>
  );
}
