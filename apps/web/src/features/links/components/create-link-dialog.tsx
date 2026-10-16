import { useQuery } from '@tanstack/react-query';
import * as React from 'react';

import type { LinkCreate } from '@scheduler/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  toast,
} from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage, serverFieldErrors } from '../../../lib/form-errors.ts';
import {
  addDays,
  detectBrowserZone,
  parseLocalDate,
  parseZone,
  startOfLocalDay,
  toIsoUtc,
} from '../../../lib/time.ts';
import { eventTypesQueryOptions } from '../../event-types/api/event-types.ts';
import { CopyLinkButton } from '../../event-types/components/copy-link-button.tsx';
import { useCreateLink } from '../api/links.ts';

interface CreateLinkDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Preselects the event (from an event type's menu). */
  eventTypeId?: string | undefined;
}

interface Fields {
  eventTypeId: string;
  label: string;
  dateFrom: string;
  dateTo: string;
  /** The last day the link works (browser-local end of day). */
  expiresOn: string;
}

const EMPTY: Omit<Fields, 'eventTypeId'> = { label: '', dateFrom: '', dateTo: '', expiresOn: '' };

/** Only the filled-in fields: the API treats a missing one as "no limit". */
function bodyOf(fields: Fields): LinkCreate {
  const label = fields.label.trim();
  return {
    eventTypeId: fields.eventTypeId,
    ...(label === '' ? {} : { label }),
    ...(fields.dateFrom === '' ? {} : { dateFrom: fields.dateFrom }),
    ...(fields.dateTo === '' ? {} : { dateTo: fields.dateTo }),
    // Works through that whole day in the owner's browser zone: expires at the next midnight.
    ...(fields.expiresOn === ''
      ? {}
      : {
          expiresAt: toIsoUtc(
            startOfLocalDay(
              addDays(parseLocalDate(fields.expiresOn), 1),
              parseZone(detectBrowserZone()),
            ),
          ),
        }),
  };
}

const FIELD_OF: Record<string, keyof Fields> = { expiresAt: 'expiresOn' };

/** "New single-use link": pick the event, optional label, dates and expiry; then copy it. */
export function CreateLinkDialog({ open, onOpenChange, eventTypeId }: CreateLinkDialogProps) {
  const events = useQuery({ ...eventTypesQueryOptions, enabled: open });
  const create = useCreateLink();
  const active = (events.data ?? []).filter((event) => event.active);
  const firstId = eventTypeId ?? active[0]?.id ?? '';
  const [fields, setFields] = React.useState<Fields>({ eventTypeId: firstId, ...EMPTY });
  const [errors, setErrors] = React.useState<Partial<Record<keyof Fields, string>>>({});
  const [url, setUrl] = React.useState<string>();
  const chosen = fields.eventTypeId === '' ? firstId : fields.eventTypeId;

  const set =
    (field: keyof Fields) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      setFields((current) => ({ ...current, [field]: event.target.value }));
    };

  const close = (next: boolean) => {
    if (!next) {
      setFields({ eventTypeId: eventTypeId ?? '', ...EMPTY });
      setErrors({});
      setUrl(undefined);
      create.reset();
    }
    onOpenChange(next);
  };

  const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrors({});
    create.mutate(bodyOf({ ...fields, eventTypeId: chosen }), {
      onSuccess: (created) => {
        setUrl(created.url);
        navigator.clipboard.writeText(created.url).then(
          () => toast.success('Link created and copied'),
          () => toast.success('Link created'),
        );
      },
      onError: (error) => {
        const fieldErrors = Object.fromEntries(
          Object.entries(serverFieldErrors(error)).map(([field, message]) => [
            FIELD_OF[field] ?? field,
            message,
          ]),
        );
        setErrors(fieldErrors);
      },
    });
  };

  const formError =
    create.isError &&
    !(create.error instanceof ApiError && create.error.code === 'VALIDATION_FAILED')
      ? formErrorMessage(create.error)
      : undefined;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {url === undefined ? 'New single-use link' : 'Your link is ready'}
          </DialogTitle>
          <DialogDescription>
            {url === undefined
              ? 'It books once, then stops working. Send it to one person.'
              : 'It is copied. You can copy it again from the links list while it is unused.'}
          </DialogDescription>
        </DialogHeader>
        {url === undefined ? (
          <form noValidate onSubmit={submit} className="space-y-4">
            <FormAlert message={formError} />
            <div className="space-y-1.5">
              <label htmlFor="link-event" className="text-sm font-medium">
                Event type
              </label>
              <select
                id="link-event"
                className="native-select flex h-10 w-full rounded-lg border border-input bg-card pl-3 pr-10 text-sm"
                value={chosen}
                onChange={set('eventTypeId')}
                aria-invalid={errors.eventTypeId !== undefined}
              >
                {active.map((event) => (
                  <option key={event.id} value={event.id}>
                    {event.title}
                  </option>
                ))}
              </select>
              {errors.eventTypeId && (
                <p className="text-sm text-destructive">{errors.eventTypeId}</p>
              )}
            </div>
            <TextField
              id="link-label"
              label="Label (optional)"
              placeholder="For Priya"
              value={fields.label}
              onChange={set('label')}
              error={errors.label}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                id="link-from"
                type="date"
                label="First day (optional)"
                value={fields.dateFrom}
                onChange={set('dateFrom')}
                error={errors.dateFrom}
              />
              <TextField
                id="link-to"
                type="date"
                label="Last day (optional)"
                value={fields.dateTo}
                onChange={set('dateTo')}
                error={errors.dateTo}
              />
            </div>
            <TextField
              id="link-expires"
              type="date"
              label="Stops working after (optional)"
              value={fields.expiresOn}
              onChange={set('expiresOn')}
              error={errors.expiresOn}
            />
            <DialogFooter>
              <Button type="submit" disabled={create.isPending || chosen === ''}>
                Create link
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="flex items-center gap-2">
            <input
              readOnly
              aria-label="Single-use link"
              value={url}
              className="flex h-9 min-w-0 flex-1 rounded-md border border-input bg-transparent px-3 text-sm"
              onFocus={(event) => {
                event.currentTarget.select();
              }}
            />
            <CopyLinkButton url={url} title="this single-use link" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
