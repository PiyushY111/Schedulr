import { zodResolver } from '@hookform/resolvers/zod';
import { useSuspenseQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { BIO_MAX_LENGTH, displayNameSchema, usernameSchema } from '@scheduler/shared';
import type { Me, ProfileUpdate } from '@scheduler/shared';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Label,
  Textarea,
  toast,
} from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { meQueryOptions } from '../../../features/auth/api.ts';
import { useUpdateProfile } from '../../../features/settings/api.ts';
import { AvatarUploader } from '../../../features/settings/components/avatar-uploader.tsx';
import { UsernameStatus } from '../../../features/settings/components/username-status.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage, serverFieldErrors, shownOnFields } from '../../../lib/form-errors.ts';

const schema = z.object({
  name: displayNameSchema,
  username: usernameSchema,
  bio: z.string().max(BIO_MAX_LENGTH, `Use at most ${String(BIO_MAX_LENGTH)} characters`),
});
type Form = z.input<typeof schema>;
const FIELDS: readonly (keyof Form)[] = ['name', 'username', 'bio'];

export function ProfileSettings() {
  const { data: me } = useSuspenseQuery(meQueryOptions);
  if (me === null) return null; // the /app loader guarantees a session
  return <ProfileForm me={me} />;
}

function ProfileForm({ me }: { me: Me }) {
  const update = useUpdateProfile();
  const {
    register,
    handleSubmit,
    watch,
    reset,
    setError,
    formState: { errors, dirtyFields, isDirty },
  } = useForm<Form, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { name: me.name, username: me.username, bio: me.bio ?? '' },
  });
  const username = watch('username');
  const bio = watch('bio');

  const onSubmit = handleSubmit((values) => {
    // Only what changed, so an unrelated field can never overwrite a newer value.
    const patch = Object.fromEntries(
      Object.keys(dirtyFields).map((field) => [field, values[field as keyof typeof values]]),
    ) as ProfileUpdate;
    update.mutate(patch, {
      onSuccess: ({ me: saved }) => {
        reset({ name: saved.name, username: saved.username, bio: saved.bio ?? '' });
        toast.success('Profile saved');
      },
      onError: (error) => {
        if (error instanceof ApiError && error.code === 'USERNAME_TAKEN') {
          setError('username', { message: 'That name is taken' }, { shouldFocus: true });
          return;
        }
        Object.entries(serverFieldErrors(error))
          .filter(([field]) => FIELDS.includes(field as keyof Form))
          .forEach(([field, message], index) => {
            setError(field as keyof Form, { message }, { shouldFocus: index === 0 });
          });
      },
    });
  });

  const handled =
    (update.error instanceof ApiError && update.error.code === 'USERNAME_TAKEN') ||
    shownOnFields(update.error, FIELDS);

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Photo</CardTitle>
          <CardDescription>Shown on your public page.</CardDescription>
        </CardHeader>
        <CardContent>
          <AvatarUploader me={me} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
          <CardDescription>How invitees see you.</CardDescription>
        </CardHeader>
        <CardContent>
          <form noValidate onSubmit={(event) => void onSubmit(event)} className="space-y-4">
            <FormAlert
              message={update.isError && !handled ? formErrorMessage(update.error) : undefined}
            />
            <TextField
              id="name"
              label="Name"
              autoComplete="name"
              error={errors.name?.message}
              {...register('name')}
            />
            <div className="space-y-1.5">
              <TextField
                id="username"
                label="Username"
                autoComplete="username"
                error={errors.username?.message}
                aria-describedby={
                  errors.username ? 'username-error username-status' : 'username-status'
                }
                {...register('username')}
              />
              <UsernameStatus id="username-status" value={username} current={me.username} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bio">Bio</Label>
              <Textarea
                id="bio"
                maxLength={BIO_MAX_LENGTH}
                aria-invalid={errors.bio ? true : undefined}
                aria-describedby="bio-count"
                {...register('bio')}
              />
              <p id="bio-count" className="text-right text-xs text-muted-foreground">
                {bio.length} / {BIO_MAX_LENGTH}
              </p>
            </div>
            <Button type="submit" disabled={!isDirty || update.isPending}>
              Save profile
            </Button>
          </form>
        </CardContent>
      </Card>
    </>
  );
}
