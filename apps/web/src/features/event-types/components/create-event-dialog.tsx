import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import * as React from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import type { z } from 'zod';

import { eventTypeCreateSchema, slugify } from '@scheduler/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage, serverFieldErrors } from '../../../lib/form-errors.ts';
import { meQueryOptions } from '../../auth/api.ts';
import { useCreateEventType } from '../api/event-types.ts';

type FormInput = z.input<typeof eventTypeCreateSchema>;
type FormOutput = z.output<typeof eventTypeCreateSchema>;

const QUICK_DURATIONS = [15, 30, 45, 60] as const;

interface CreateEventDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** The default stays while it is still selected; otherwise the shortest remaining one. */
const keepDefault = (durations: number[], current: number) =>
  durations.includes(current) ? current : Math.min(...durations) || current;

export function CreateEventDialog({ open, onOpenChange }: CreateEventDialogProps) {
  const navigate = useNavigate();
  const create = useCreateEventType();
  const { data: me } = useQuery(meQueryOptions);
  const [slugEdited, setSlugEdited] = React.useState(false);
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    reset,
    formState: { errors },
  } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(eventTypeCreateSchema),
    defaultValues: { title: '', slug: '', durations: [30], defaultDuration: 30 },
  });
  const durations = watch('durations');
  const slug = watch('slug') ?? '';
  const titleField = register('title', {
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      if (!slugEdited)
        setValue('slug', event.target.value.trim() === '' ? '' : slugify(event.target.value));
    },
  });

  const toggleDuration = (minutes: number) => {
    const next = durations.includes(minutes)
      ? durations.filter((value) => value !== minutes)
      : [...durations, minutes].sort((a, b) => a - b);
    setValue('durations', next, { shouldValidate: next.length === 0 });
    setValue('defaultDuration', keepDefault(next, watch('defaultDuration')));
  };

  const close = (next: boolean) => {
    if (!next) {
      reset();
      setSlugEdited(false);
      create.reset();
    }
    onOpenChange(next);
  };

  const onSubmit = handleSubmit((values) => {
    create.mutate(values, {
      onSuccess: (saved) => {
        close(false);
        void navigate(`/app/event-types/${saved.id}`);
      },
      onError: (error) => {
        if (error instanceof ApiError && error.code === 'SLUG_TAKEN') {
          const { suggestion } = (error.details ?? {}) as { suggestion?: string };
          if (suggestion !== undefined) setValue('slug', suggestion);
          setSlugEdited(true);
          setError('slug', { message: error.message });
          return;
        }
        for (const [field, message] of Object.entries(serverFieldErrors(error))) {
          setError(field as keyof FormInput, { message });
        }
      },
    });
  });

  const formError =
    create.isError &&
    !(
      create.error instanceof ApiError &&
      ['SLUG_TAKEN', 'VALIDATION_FAILED'].includes(create.error.code)
    )
      ? formErrorMessage(create.error)
      : undefined;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New event type</DialogTitle>
          <DialogDescription>You can change everything later.</DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-4">
          <FormAlert message={formError} />
          <TextField id="event-title" label="Title" error={errors.title?.message} {...titleField} />
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Duration</legend>
            <div className="flex flex-wrap gap-2">
              {QUICK_DURATIONS.map((minutes) => (
                <Button
                  key={minutes}
                  type="button"
                  size="sm"
                  variant={durations.includes(minutes) ? 'default' : 'outline'}
                  aria-pressed={durations.includes(minutes)}
                  onClick={() => {
                    toggleDuration(minutes);
                  }}
                >
                  {minutes} min
                </Button>
              ))}
            </div>
            {errors.durations?.message && (
              <p className="text-sm text-destructive">{errors.durations.message}</p>
            )}
          </fieldset>
          <TextField
            id="event-slug"
            label="Link"
            autoComplete="off"
            error={errors.slug?.message}
            hint="Lowercase letters, numbers and hyphens"
            {...register('slug', {
              onChange: () => {
                setSlugEdited(true);
              },
              setValueAs: (value: string) => (value === '' ? undefined : value),
            })}
          />
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {`…/${me?.username ?? ''}/${slug || 'your-link'}`}
          </p>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                close(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
