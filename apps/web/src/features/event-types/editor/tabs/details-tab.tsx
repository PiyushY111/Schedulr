import { get } from 'react-hook-form';
import type { UseFormReturn } from 'react-hook-form';

import { Label, Textarea } from '@scheduler/ui';

import { TextField } from '../../../../components/form-field.tsx';
import { LocationEditor } from '../../components/location-editor/location-editor.tsx';
import { describedBy } from '../fields/described-by.ts';
import { DurationChips } from '../fields/duration-chips.tsx';
import { FieldMessage } from '../fields/field-message.tsx';
import type { DetailsInput, DetailsOutput } from '../form-model.ts';

type DetailsForm = UseFormReturn<DetailsInput, unknown, DetailsOutput>;

const messageOf = (form: DetailsForm, path: string) =>
  (get(form.formState.errors, path) as { message?: string } | undefined)?.message;

export function DetailsTab({
  form,
  username,
  meetReady,
}: {
  form: DetailsForm;
  username: string;
  meetReady: boolean;
}) {
  const { register, watch, setValue } = form;
  const slug = watch('slug') ?? '';
  const descriptionError = messageOf(form, 'description');
  return (
    <div className="space-y-5">
      <TextField
        id="field-title"
        label="Title"
        error={messageOf(form, 'title')}
        {...register('title')}
      />
      <TextField
        id="field-slug"
        label="Link"
        autoComplete="off"
        error={messageOf(form, 'slug')}
        hint={`…/${username}/${slug}`}
        {...register('slug')}
      />
      <div className="space-y-1.5">
        <Label htmlFor="field-description">Description</Label>
        <Textarea
          id="field-description"
          aria-invalid={descriptionError ? true : undefined}
          aria-describedby={describedBy('field-description', descriptionError)}
          {...register('description')}
        />
        <FieldMessage id="field-description" error={descriptionError} />
      </div>
      <DurationChips
        durations={watch('durations')}
        defaultDuration={watch('defaultDuration')}
        error={messageOf(form, 'durations')}
        defaultError={messageOf(form, 'defaultDuration')}
        onChange={({ durations, defaultDuration }) => {
          setValue('durations', durations, { shouldDirty: true });
          setValue('defaultDuration', defaultDuration, { shouldDirty: true });
        }}
      />
      <div className="space-y-1.5">
        <Label htmlFor="field-color">Colour</Label>
        <input
          id="field-color"
          type="color"
          className="h-9 w-16 cursor-pointer rounded-md border"
          {...register('color')}
        />
      </div>
      <LocationEditor
        value={watch('locations') ?? []}
        meetReady={meetReady}
        errorOf={(path) => messageOf(form, path === '' ? 'locations' : `locations.${path}`)}
        onChange={(locations) => {
          setValue('locations', locations, { shouldDirty: true });
        }}
      />
      <fieldset id="field-visibility" className="space-y-2">
        <legend className="text-sm font-medium">Visibility</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" value="PUBLIC" {...register('visibility')} /> Public: listed on your
          profile
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" value="SECRET" {...register('visibility')} /> Secret: only people with
          the link
        </label>
      </fieldset>
    </div>
  );
}
