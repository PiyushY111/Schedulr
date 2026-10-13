import * as React from 'react';
import { useBlocker } from 'react-router-dom';

import type { TemplateIssueView, TemplateSlot } from '@scheduler/shared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  cn,
  Input,
  Label,
  Textarea,
  toast,
} from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useDebouncedValue } from '../../../lib/use-debounced-value.ts';
import {
  useResetTemplate,
  useSaveTemplate,
  useTemplatePreview,
  useTemplateVariables,
} from '../api/templates.ts';
import { insertVariable, issuesFor } from '../lib/editor.ts';

import { LivePreview } from './live-preview.tsx';
import { VariablePicker } from './variable-picker.tsx';

/** How long typing must pause before the preview re-renders. */
const PREVIEW_DEBOUNCE_MS = 300;

export interface TemplateEditorProps {
  slot: TemplateSlot;
  eventTypeId: string | undefined;
  /** What the fields start from: this level's override, else the next level, else the default. */
  initial: { subject: string; body: string };
  /** A row exists at this level (event or global), so "Reset" has something to remove. */
  hasOverride: boolean;
}

type Field = 'subject' | 'body';

const issuesOf = (error: unknown): TemplateIssueView[] => {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_FAILED') return [];
  const issues = (error.details as { issues?: TemplateIssueView[] } | undefined)?.issues;
  return Array.isArray(issues) ? issues : [];
};

function IssueList({ issues }: { issues: readonly TemplateIssueView[] }) {
  const lines = [...issuesFor(issues, 'subject'), ...issuesFor(issues, 'body')];
  return (
    <div role="status" aria-label="Template problems" aria-live="polite">
      {lines.length > 0 && (
        <ul className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Discard your changes?" when leaving with unsaved edits (in-app links and tab close). */
function UnsavedChangesGuard({ isDirty }: { isDirty: boolean }) {
  const blocker = useBlocker(isDirty);
  React.useEffect(() => {
    if (!isDirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
    };
  }, [isDirty]);

  return (
    <AlertDialog
      open={blocker.state === 'blocked'}
      onOpenChange={(open) => {
        if (!open && blocker.state === 'blocked') blocker.reset();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Discard your changes?</AlertDialogTitle>
          <AlertDialogDescription>
            Your edits to this email have not been saved.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep editing</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              if (blocker.state === 'blocked') blocker.proceed();
            }}
          >
            Discard
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * Phase 10 M2: subject + Markdown-lite body, a variable picker that inserts at the cursor, the
 * server's positioned issues (announced politely) and a debounced live preview of the whole email.
 */
export function TemplateEditor({ slot, eventTypeId, initial, hasOverride }: TemplateEditorProps) {
  const [subject, setSubject] = React.useState(initial.subject);
  const [body, setBody] = React.useState(initial.body);
  const [pane, setPane] = React.useState<'edit' | 'preview'>('edit');
  const subjectRef = React.useRef<HTMLInputElement>(null);
  const bodyRef = React.useRef<HTMLTextAreaElement>(null);
  const lastField = React.useRef<Field>('body');
  const variables = useTemplateVariables(slot.trigger, eventTypeId);
  const save = useSaveTemplate(slot, eventTypeId);
  const reset = useResetTemplate(slot, eventTypeId);

  const draft = useDebouncedValue({ subject, body }, PREVIEW_DEBOUNCE_MS);
  const preview = useTemplatePreview({
    ...slot,
    ...draft,
    ...(eventTypeId === undefined ? {} : { eventTypeId }),
  });
  const isDirty = subject !== initial.subject || body !== initial.body;
  const saveIssues = issuesOf(save.error);
  const issues = saveIssues.length > 0 ? saveIssues : (preview.data?.issues ?? []);

  const change = (field: Field, value: string) => {
    if (save.isError) save.reset();
    if (field === 'subject') setSubject(value);
    else setBody(value);
  };

  const insert = (name: string) => {
    const field = lastField.current;
    const element = field === 'subject' ? subjectRef.current : bodyRef.current;
    const value = field === 'subject' ? subject : body;
    const start = element?.selectionStart ?? value.length;
    const end = element?.selectionEnd ?? value.length;
    const next = insertVariable(value, start, end, name);
    change(field, next.value);
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(next.caret, next.caret);
    });
  };

  const onSubmit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(
      { subject, body },
      {
        onSuccess: () => {
          toast.success('Template saved. The next emails use it.');
        },
      },
    );
  };

  const onReset = () => {
    reset.mutate(undefined, {
      onSuccess: () => {
        toast.success('Reset. The next emails use the default wording.');
      },
    });
  };

  const unexpected = save.isError && saveIssues.length === 0 ? save.error : reset.error;

  return (
    <div className="space-y-4">
      <UnsavedChangesGuard isDirty={isDirty && !save.isPending} />
      <div className="flex gap-2 lg:hidden" role="group" aria-label="Editor view">
        {(['edit', 'preview'] as const).map((value) => (
          <Button
            key={value}
            type="button"
            size="sm"
            variant={pane === value ? 'secondary' : 'ghost'}
            aria-pressed={pane === value}
            onClick={() => {
              setPane(value);
            }}
          >
            {value === 'edit' ? 'Edit' : 'Preview'}
          </Button>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <form
          onSubmit={onSubmit}
          aria-label="Email template"
          className={cn('space-y-4', pane === 'edit' ? '' : 'hidden', 'lg:block')}
        >
          <div className="space-y-1.5">
            <Label htmlFor="template-subject">Subject</Label>
            <Input
              id="template-subject"
              ref={subjectRef}
              value={subject}
              maxLength={200}
              onFocus={() => {
                lastField.current = 'subject';
              }}
              onChange={(event) => {
                change('subject', event.target.value);
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="template-body">Body</Label>
            <Textarea
              id="template-body"
              ref={bodyRef}
              value={body}
              rows={14}
              maxLength={20_000}
              aria-describedby="template-body-help"
              className="font-mono text-sm"
              onFocus={() => {
                lastField.current = 'body';
              }}
              onChange={(event) => {
                change('body', event.target.value);
              }}
            />
            <p id="template-body-help" className="text-xs text-muted-foreground">
              **bold**, *italic*, [link text](https://…), lines starting with “- ” make a list. A
              blank line starts a new paragraph.
            </p>
          </div>
          <IssueList issues={issues} />
          <VariablePicker variables={variables.data ?? []} onInsert={insert} />
          <FormAlert message={unexpected ? formErrorMessage(unexpected) : undefined} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending}>
              Save
            </Button>
            {hasOverride && (
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button type="button" variant="outline" disabled={reset.isPending}>
                    Reset to default
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Reset this email?</AlertDialogTitle>
                    <AlertDialogDescription>
                      {eventTypeId === undefined
                        ? 'Your wording is removed and the built-in email is sent again.'
                        : 'This event’s wording is removed; it uses your global version or the built-in email.'}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={onReset}>Reset</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
          </div>
        </form>
        <div className={cn(pane === 'preview' ? '' : 'hidden', 'lg:block')}>
          <LivePreview preview={preview.data} isFetching={preview.isFetching} />
        </div>
      </div>
    </div>
  );
}
