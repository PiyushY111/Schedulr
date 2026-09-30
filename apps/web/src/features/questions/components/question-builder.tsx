import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, GripVertical, Pencil, Plus, Trash2 } from 'lucide-react';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useBlocker } from 'react-router-dom';

import { MAX_QUESTIONS } from '@scheduler/shared';
import type { QuestionView } from '@scheduler/shared';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  Skeleton,
  toast,
} from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { QuestionField } from '../../booking/components/question-field.tsx';
import type { BookingFormOutput, BookingFormValues } from '../../booking/lib/form-model.ts';
import { questionsQuery, useSaveQuestions } from '../api.ts';
import { draftOf, inputOf, previewOf, TYPE_LABELS } from '../model.ts';
import type { QuestionDraft } from '../model.ts';

import { QuestionEditor } from './question-editor.tsx';

interface RowProps {
  draft: QuestionDraft;
  index: number;
  count: number;
  onMove: (from: number, to: number) => void;
  onEdit: () => void;
  onDelete: () => void;
}

function QuestionRow({ draft, index, count, onMove, onEdit, onDelete }: RowProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition } =
    useSortable({ id: draft.key });
  const name = draft.label;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className="flex items-center gap-2 rounded-md border bg-background p-2"
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        aria-label={`Drag to reorder ${name}`}
        className="cursor-grab rounded p-1 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{name}</p>
        <p className="text-xs text-muted-foreground">
          {TYPE_LABELS[draft.type]}
          {draft.required && (
            <Badge variant="secondary" className="ml-2">
              Required
            </Badge>
          )}
        </p>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Move ${name} up`}
        disabled={index === 0}
        onClick={() => {
          onMove(index, index - 1);
        }}
      >
        <ArrowUp className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Move ${name} down`}
        disabled={index === count - 1}
        onClick={() => {
          onMove(index, index + 1);
        }}
      >
        <ArrowDown className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Edit ${name}`}
        onClick={onEdit}
      >
        <Pencil className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Delete ${name}`}
        onClick={onDelete}
      >
        <Trash2 className="h-4 w-4" aria-hidden="true" />
      </Button>
    </li>
  );
}

/** What the invitee will see, rendered with the booking form's own field component. */
function Preview({ drafts }: { drafts: readonly QuestionDraft[] }) {
  const { control } = useForm<BookingFormValues, unknown, BookingFormOutput>();
  return (
    <section
      aria-labelledby="questions-preview"
      className="space-y-4 rounded-lg border bg-muted/30 p-4"
    >
      <h2 id="questions-preview" className="text-sm font-semibold">
        Preview
      </h2>
      {drafts.length === 0 ? (
        <p className="text-sm text-muted-foreground">Invitees are asked only for name and email.</p>
      ) : (
        drafts.map((draft) => (
          <QuestionField key={draft.key} question={previewOf(draft)} control={control} disabled />
        ))
      )}
    </section>
  );
}

let newKeyCount = 0;
const newKey = () => {
  newKeyCount += 1;
  return `new-${String(newKeyCount)}`;
};

function Builder({ eventTypeId, saved }: { eventTypeId: string; saved: QuestionView[] }) {
  const initial = React.useMemo(() => saved.map(draftOf), [saved]);
  const [drafts, setDrafts] = React.useState(initial);
  const [editing, setEditing] = React.useState<QuestionDraft>();
  const save = useSaveQuestions(eventTypeId);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const dirty = JSON.stringify(drafts.map(inputOf)) !== JSON.stringify(initial.map(inputOf));
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );

  const moveItem = (from: number, to: number) => {
    if (to < 0 || to >= drafts.length) return;
    setDrafts((current) => arrayMove(current, from, to));
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null || active.id === over.id) return;
    const keys = drafts.map((draft) => draft.key);
    moveItem(keys.indexOf(String(active.id)), keys.indexOf(String(over.id)));
  };

  const saveAll = () => {
    save.mutate(
      { questions: drafts.map(inputOf) },
      {
        onSuccess: (next) => {
          setDrafts(next.map(draftOf));
          toast.success('Questions saved');
        },
      },
    );
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-4">
        <FormAlert message={save.error ? formErrorMessage(save.error) : undefined} />
        {drafts.length === 0 ? (
          <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            No questions yet. Name and email are always asked.
          </p>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext
              items={drafts.map((draft) => draft.key)}
              strategy={verticalListSortingStrategy}
            >
              <ol aria-label="Questions" className="space-y-2">
                {drafts.map((draft, index) => (
                  <QuestionRow
                    key={draft.key}
                    draft={draft}
                    index={index}
                    count={drafts.length}
                    onMove={moveItem}
                    onEdit={() => {
                      setEditing(draft);
                    }}
                    onDelete={() => {
                      setDrafts((current) => current.filter((item) => item.key !== draft.key));
                    }}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={drafts.length >= MAX_QUESTIONS}
            onClick={() => {
              setEditing({
                key: newKey(),
                type: 'SHORT_TEXT',
                label: '',
                helpText: null,
                options: [],
                required: false,
              });
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add question
          </Button>
          <Button type="button" disabled={!dirty || save.isPending} onClick={saveAll}>
            {save.isPending ? 'Saving…' : 'Save questions'}
          </Button>
        </div>
      </div>
      <Preview drafts={drafts} />
      <QuestionEditor
        draft={editing}
        onClose={() => {
          setEditing(undefined);
        }}
        onSave={(next) => {
          setDrafts((current) =>
            current.some((item) => item.key === next.key)
              ? current.map((item) => (item.key === next.key ? next : item))
              : [...current, next],
          );
          setEditing(undefined);
        }}
      />
      <AlertDialog open={blocker.state === 'blocked'}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving the questions?</AlertDialogTitle>
            <AlertDialogDescription>
              Your changes to the questions will be lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => blocker.reset?.()}>Stay</AlertDialogCancel>
            <AlertDialogAction onClick={() => blocker.proceed?.()}>Leave</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** The "Questions" tab of the event editor: its own list, its own save (PUT the whole list). */
export function QuestionBuilder({ eventTypeId }: { eventTypeId: string }) {
  const questions = useQuery(questionsQuery(eventTypeId));
  if (questions.isError) {
    return <FormAlert message={formErrorMessage(questions.error)} />;
  }
  if (questions.isPending) return <Skeleton className="h-40 w-full" />;
  return <Builder eventTypeId={eventTypeId} saved={questions.data} />;
}
