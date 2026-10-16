import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { AVATAR_MAX_BYTES, AVATAR_MIME_TYPES } from '@scheduler/shared';
import type { Me } from '@scheduler/shared';
import { Alert, Avatar, Button, Label } from '@scheduler/ui';

import { apiClient } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { ME_KEY } from '../../auth/api.ts';
import { useRemoveAvatar } from '../api.ts';

const ALLOWED: ReadonlySet<string> = new Set(AVATAR_MIME_TYPES);

function clientProblem(file: File): string | undefined {
  if (!ALLOWED.has(file.type)) return 'Use a JPG, PNG or WebP image.';
  if (file.size > AVATAR_MAX_BYTES) return 'Use an image of at most 5 MB.';
  return undefined;
}

/** The API checks the photo, re-encodes it and stores the result; the file is the request body. */
const uploadAvatar = (file: File) => apiClient.put<{ me: Me }>('/me/avatar', file);

export function AvatarUploader({ me }: { me: Me }) {
  const inputId = useId();
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState<string>();
  const upload = useMutation({
    mutationFn: uploadAvatar,
    onSuccess: ({ me: updated }) => {
      queryClient.setQueryData(ME_KEY, updated);
    },
  });
  const remove = useRemoveAvatar();

  const error =
    problem ??
    (upload.isError
      ? formErrorMessage(upload.error)
      : remove.isError
        ? formErrorMessage(remove.error)
        : undefined);

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    const issue = clientProblem(file);
    setProblem(issue);
    upload.reset();
    remove.reset();
    if (!issue) upload.mutate(file);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-4">
        <Avatar src={me.avatarUrl} name={me.name} className="h-20 w-20 text-xl" />
        <div className="flex flex-wrap gap-2">
          {/* The real (visually hidden) input comes first so its focus can style the label. */}
          <input
            id={inputId}
            type="file"
            accept={AVATAR_MIME_TYPES.join(',')}
            className="peer sr-only"
            disabled={upload.isPending}
            onChange={(event) => {
              handleFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <Button
            asChild
            variant="outline"
            size="sm"
            className="peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2"
          >
            <Label htmlFor={inputId} className="cursor-pointer">
              {upload.isPending ? 'Uploading…' : 'Upload a photo'}
            </Label>
          </Button>
          {me.avatarUrl && (
            <Button
              variant="ghost"
              size="sm"
              disabled={remove.isPending || upload.isPending}
              onClick={() => {
                upload.reset();
                remove.mutate(undefined);
              }}
            >
              Remove
            </Button>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        JPG, PNG or WebP, at least 128×128, up to 5 MB.
      </p>
      <p aria-live="polite" className="text-sm text-muted-foreground">
        {upload.isSuccess && 'Photo updated'}
      </p>
      {error && (
        <Alert role="alert" variant="destructive">
          {error}
        </Alert>
      )}
    </div>
  );
}
