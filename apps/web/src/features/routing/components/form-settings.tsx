import * as React from 'react';
import { useNavigate } from 'react-router-dom';

import type { RoutingFormView, RoutingTarget } from '@scheduler/routing';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Label,
  toast,
} from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useDeleteRoutingForm, usePatchRoutingForm } from '../api.ts';

import { TargetPicker } from './target-picker.tsx';

/** Phase 13 M4: the form's name, link, on/off switch and fallback target. */
export function FormSettings({ form }: { form: RoutingFormView }) {
  const navigate = useNavigate();
  const patch = usePatchRoutingForm(form.id);
  const remove = useDeleteRoutingForm();
  const [title, setTitle] = React.useState(form.title);
  const [slug, setSlug] = React.useState(form.slug);
  const [description, setDescription] = React.useState(form.description ?? '');
  const [fallback, setFallback] = React.useState<RoutingTarget>(form.fallback);
  const [confirming, setConfirming] = React.useState(false);

  return (
    <div className="space-y-6">
      <FormAlert message={patch.isError ? formErrorMessage(patch.error) : undefined} />
      <TextField
        id="routing-title"
        label="Title"
        value={title}
        onChange={(event) => {
          setTitle(event.target.value);
        }}
      />
      <TextField
        id="routing-slug"
        label="Link"
        hint={`Your form lives at …/r/${slug}`}
        value={slug}
        onChange={(event) => {
          setSlug(event.target.value);
        }}
      />
      <div className="space-y-1.5">
        <Label htmlFor="routing-description">Intro (optional)</Label>
        <textarea
          id="routing-description"
          className="min-h-20 w-full rounded-md border bg-background p-2 text-sm"
          maxLength={2000}
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
          }}
        />
      </div>
      <section aria-labelledby="routing-fallback" className="space-y-2">
        <h3 id="routing-fallback" className="text-base font-semibold">
          Fallback
        </h3>
        <p className="text-sm text-muted-foreground">Where anyone no rule matches goes.</p>
        <TargetPicker
          idPrefix="fallback"
          target={fallback}
          fields={form.fields}
          onChange={setFallback}
        />
      </section>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={patch.isPending}
          onClick={() => {
            patch.mutate(
              {
                title,
                slug,
                description: description.trim() === '' ? null : description,
                fallback,
              },
              { onSuccess: () => toast.success('Settings saved') },
            );
          }}
        >
          {patch.isPending ? 'Saving…' : 'Save settings'}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={patch.isPending}
          onClick={() => {
            patch.mutate(
              { active: !form.active },
              {
                onSuccess: (saved) => toast.success(saved.active ? 'Form is live' : 'Form is off'),
              },
            );
          }}
        >
          {form.active ? 'Turn off' : 'Turn on'}
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="ml-auto text-destructive"
          onClick={() => {
            setConfirming(true);
          }}
        >
          Delete form
        </Button>
      </div>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {form.title}?</AlertDialogTitle>
            <AlertDialogDescription>
              Its link stops working and its submissions and stats are deleted. Bookings stay.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                remove.mutate(form.id, {
                  onSuccess: () => {
                    toast.success('Form deleted');
                    void navigate('/app/routing-forms', { replace: true });
                  },
                  onError: (error) => toast.error(formErrorMessage(error)),
                });
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
