import { useQuery } from '@tanstack/react-query';
import * as React from 'react';

import { SNIPPET_MIN_SLOTS } from '@scheduler/shared';
import type { CreatedSnippet } from '@scheduler/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Switch,
  toast,
} from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { TimeZonePicker } from '../../../components/time-zone-picker/index.ts';
import { ApiError } from '../../../lib/api-client.ts';
import { now } from '../../../lib/clock.ts';
import { formErrorMessage, serverFieldErrors } from '../../../lib/form-errors.ts';
import { detectBrowserZone, fromIsoUtc, localDateOf, parseZone } from '../../../lib/time.ts';
import { meQueryOptions } from '../../auth/api.ts';
import { eventTypesQueryOptions } from '../../event-types/api/event-types.ts';
import { useCreateSnippet } from '../api/snippets.ts';
import { copyRich } from '../lib/clipboard.ts';

import { SnippetSlotPicker } from './snippet-slot-picker.tsx';

interface QuickShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Preselects the event (from an event type's menu). */
  eventTypeId?: string | undefined;
}

/** The starts a 409 SLOT_UNAVAILABLE names (taken or held since the picker loaded). */
function unavailableOf(error: unknown): string[] {
  if (!(error instanceof ApiError) || error.code !== 'SLOT_UNAVAILABLE') return [];
  const listed = (error.details as { unavailable?: { startUtc?: unknown }[] } | undefined)
    ?.unavailable;
  return (listed ?? []).flatMap((item) =>
    typeof item.startUtc === 'string' ? [item.startUtc] : [],
  );
}

/** Same instant whatever the ISO spelling (`…:00Z` from the API, `…:00.000Z` elsewhere). */
const sameInstant = (a: string, b: string) => fromIsoUtc(a) === fromIsoUtc(b);

function SnippetResult({ created }: { created: CreatedSnippet }) {
  const copy = async () => {
    try {
      const result = await copyRich(created);
      toast.success(
        result === 'rich'
          ? 'Copied. Paste it into your email.'
          : 'Copied as plain text (this browser cannot copy the buttons).',
      );
    } catch {
      toast.error('Could not copy. Select the text below and copy it yourself.');
    }
  };
  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(created.text);
      toast.success('Plain text copied');
    } catch {
      toast.error('Could not copy. Select the text below and copy it yourself.');
    }
  };
  return (
    <div className="space-y-4">
      <iframe
        title="Email preview"
        sandbox=""
        srcDoc={created.html}
        className="h-64 w-full rounded-md border bg-white"
      />
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Plain-text version</summary>
        <pre className="mt-2 whitespace-pre-wrap break-all rounded-md border bg-muted/40 p-3 text-xs">
          {created.text}
        </pre>
      </details>
      <DialogFooter className="gap-2 sm:gap-2">
        <Button type="button" variant="outline" onClick={() => void copyText()}>
          Copy plain text
        </Button>
        <Button type="button" onClick={() => void copy()}>
          Copy
        </Button>
      </DialogFooter>
    </div>
  );
}

/**
 * Phase 11 M6 "Share times by email": pick an event and 3–5 of its free times, optionally hold
 * them for 24 h, then copy an email-safe snippet whose every time is a one-click link.
 */
export function QuickShareDialog({ open, onOpenChange, eventTypeId }: QuickShareDialogProps) {
  const { data: me } = useQuery(meQueryOptions);
  const events = useQuery({ ...eventTypesQueryOptions, enabled: open });
  const create = useCreateSnippet();
  const ownerZone = me?.timeZone ?? detectBrowserZone();
  const active = (events.data ?? []).filter((event) => event.active);

  const [chosenEventId, setChosenEventId] = React.useState(eventTypeId ?? '');
  const [duration, setDuration] = React.useState<number>();
  const [selected, setSelected] = React.useState<string[]>([]);
  const [hold, setHold] = React.useState(false);
  const [zoneChoice, setZoneChoice] = React.useState<string>();
  const [weekChoice, setWeekChoice] = React.useState<string>();
  const [error, setError] = React.useState<string>();
  const [created, setCreated] = React.useState<CreatedSnippet>();

  const event = active.find((item) => item.id === (chosenEventId || eventTypeId)) ?? active[0];
  const durationMin = duration ?? event?.defaultDuration ?? 30;
  const zone = parseZone(zoneChoice ?? ownerZone);
  const today = localDateOf(now(), zone);
  const weekStart = weekChoice !== undefined && weekChoice > today ? weekChoice : today;
  const refused = unavailableOf(create.error);
  const isUnavailable = (iso: string) => refused.some((item) => sameInstant(item, iso));

  const reset = () => {
    setChosenEventId(eventTypeId ?? '');
    setDuration(undefined);
    setSelected([]);
    setHold(false);
    setZoneChoice(undefined);
    setWeekChoice(undefined);
    setError(undefined);
    setCreated(undefined);
    create.reset();
  };

  const close = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const changeEvent = (id: string) => {
    setChosenEventId(id);
    setDuration(undefined);
    setSelected([]);
  };

  const submit = (submitted: React.SyntheticEvent<HTMLFormElement>) => {
    submitted.preventDefault();
    setError(undefined);
    if (event === undefined) return;
    if (selected.length < SNIPPET_MIN_SLOTS) {
      setError(`Pick at least ${String(SNIPPET_MIN_SLOTS)} times.`);
      return;
    }
    create.mutate(
      {
        eventTypeId: event.id,
        slots: selected.map((startUtc) => ({ startUtc, durationMin })),
        timeZone: zone,
        hold,
      },
      {
        onSuccess: setCreated,
        onError: (failure) => {
          const fields = Object.values(serverFieldErrors(failure));
          if (unavailableOf(failure).length > 0)
            setError(
              'Some times are not free any more (marked in red): remove them and pick others.',
            );
          else setError(fields[0] ?? formErrorMessage(failure));
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {created === undefined ? 'Share times by email' : 'Your times are ready'}
          </DialogTitle>
          <DialogDescription>
            {created === undefined
              ? 'Each time becomes a one-click link. Paste them into any email; the first time booked wins.'
              : 'Copy the snippet and paste it into your email. Each button opens a prefilled booking.'}
          </DialogDescription>
        </DialogHeader>
        {created !== undefined ? (
          <SnippetResult created={created} />
        ) : (
          <form noValidate onSubmit={submit} className="space-y-4">
            <FormAlert message={error} />
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="snippet-event">Event type</Label>
                <select
                  id="snippet-event"
                  className="native-select flex h-10 w-full rounded-lg border border-input bg-card pl-3 pr-10 text-sm"
                  value={event?.id ?? ''}
                  onChange={(change) => {
                    changeEvent(change.target.value);
                  }}
                >
                  {active.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title}
                    </option>
                  ))}
                </select>
              </div>
              {event !== undefined && event.durations.length > 1 && (
                <div className="space-y-1.5">
                  <Label htmlFor="snippet-duration">Length</Label>
                  <select
                    id="snippet-duration"
                    className="native-select flex h-10 w-full rounded-lg border border-input bg-card pl-3 pr-10 text-sm"
                    value={durationMin}
                    onChange={(change) => {
                      setDuration(Number(change.target.value));
                      setSelected([]);
                    }}
                  >
                    {event.durations.map((minutes) => (
                      <option key={minutes} value={minutes}>{`${String(minutes)} min`}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            <TimeZonePicker
              id="snippet-zone"
              label="Show times in"
              value={zone}
              onChange={(next) => {
                setZoneChoice(next);
              }}
            />
            {event !== undefined && (
              <SnippetSlotPicker
                eventTypeId={event.id}
                durationMin={durationMin}
                zone={zone}
                selected={selected}
                onChange={setSelected}
                firstDay={today}
                weekStart={weekStart}
                onWeekChange={setWeekChoice}
                unavailable={new Set(selected.filter(isUnavailable))}
              />
            )}
            <div className="flex items-start justify-between gap-4 rounded-md border p-3">
              <div className="space-y-1">
                <Label htmlFor="snippet-hold">Hold these times for 24 h</Label>
                <p className="text-xs text-muted-foreground">
                  Nobody else can book them meanwhile. Once one is booked, the others are let go.
                </p>
              </div>
              <Switch id="snippet-hold" checked={hold} onCheckedChange={setHold} />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={create.isPending || event === undefined}>
                {create.isPending ? 'Creating…' : 'Create'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
