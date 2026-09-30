import * as React from 'react';

import { Button, Label, Textarea } from '@scheduler/ui';

import { useUpdateNotes } from '../api/queries.ts';

const AUTOSAVE_MS = 800;
const NOTES_MAX = 5000;

/** Owner-only notes, saved a moment after typing stops. */
export function PrivateNotes({ uid, initial }: { uid: string; initial: string | null }) {
  const [text, setText] = React.useState(initial ?? '');
  const [saved, setSaved] = React.useState(initial ?? '');
  const update = useUpdateNotes(uid);
  const { mutate } = update;

  const save = React.useCallback(
    (value: string) => {
      mutate(value === '' ? null : value, {
        onSuccess: () => {
          setSaved(value);
        },
      });
    },
    [mutate],
  );

  React.useEffect(() => {
    if (text === saved) return;
    const timer = window.setTimeout(() => {
      save(text);
    }, AUTOSAVE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [text, saved, save]);

  let status: React.ReactNode = null;
  if (update.isPending) status = 'Saving…';
  else if (update.isError)
    status = (
      <span className="text-destructive">
        Could not save.{' '}
        <Button
          type="button"
          variant="link"
          size="sm"
          className="h-auto p-0"
          onClick={() => {
            save(text);
          }}
        >
          Retry
        </Button>
      </span>
    );
  else if (update.isSuccess && text === saved) status = 'Saved';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <Label htmlFor={`notes-${uid}`}>Private notes</Label>
        <span className="text-xs text-muted-foreground" role="status">
          {status}
        </span>
      </div>
      <Textarea
        id={`notes-${uid}`}
        maxLength={NOTES_MAX}
        placeholder="Only you can see these."
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
      />
    </div>
  );
}
