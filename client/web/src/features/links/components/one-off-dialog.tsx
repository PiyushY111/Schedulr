import { useQuery } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import * as React from 'react';

import { locationSchema } from '@scheduler/shared';
import type { CreatedOneOff, LocationKind, OneOffCreate, TimeWindow } from '@scheduler/shared';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  toast,
} from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { now } from '../../../lib/clock.ts';
import { formErrorMessage, serverFieldErrors } from '../../../lib/form-errors.ts';
import {
  addDays,
  detectBrowserZone,
  formatSlotTime,
  fromIsoUtc,
  localDateOf,
  parseLocalDate,
  parseZone,
  resolveWallTime,
  toIsoUtc,
} from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { meQueryOptions } from '../../auth/api.ts';
import { longDate } from '../../availability/lib/calendar.ts';
import { browserLocale } from '../../booking/lib/format.ts';
import { eventTypesQueryOptions } from '../../event-types/api/event-types.ts';
import { CopyLinkButton } from '../../event-types/components/copy-link-button.tsx';
import {
  blankLocation,
  compactLocation,
  LOCATION_LABELS,
} from '../../event-types/components/location-editor/labels.ts';
import type { EditableLocation } from '../../event-types/components/location-editor/labels.ts';
import { LocationFields } from '../../event-types/components/location-editor/location-fields.tsx';
import { useCreateOneOff } from '../api/links.ts';

const QUICK_DURATIONS = [15, 30, 45, 60] as const;
const KINDS = Object.keys(LOCATION_LABELS) as LocationKind[];

/** One window as the owner types it: an owner-local day and wall-clock times. */
interface WindowRow {
  key: number;
  day: string;
  from: string;
  to: string;
}

const minutesOf = (time: string) => {
  const [hours = '0', minutes = '0'] = time.split(':');
  return Number(hours) * 60 + Number(minutes);
};

/** A wall-clock time in `zone` as an instant (the earlier of a repeated hour; a skipped one jumps). */
function instantOf(day: string, time: string, zone: IanaZone): string {
  const minute = minutesOf(time);
  // 24:00 is the next day's midnight.
  const [date, wall] =
    minute >= 1440 ? [addDays(parseLocalDate(day), 1), 0] : [parseLocalDate(day), minute];
  const resolved = resolveWallTime(date, wall, zone);
  switch (resolved.kind) {
    case 'exact':
      return toIsoUtc(resolved.instant);
    case 'ambiguous':
      return toIsoUtc(resolved.earlier);
    case 'gap':
      return toIsoUtc(resolved.transition);
  }
}

interface OneOffDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Phase 11 M3 "One-off meeting": a single-use link with its own title, duration and place,
 * bookable only inside the windows picked here (intersected with real free time by the API).
 */
export function OneOffDialog({ open, onOpenChange }: OneOffDialogProps) {
  const { data: me } = useQuery(meQueryOptions);
  const events = useQuery({ ...eventTypesQueryOptions, enabled: open });
  const create = useCreateOneOff();
  const zone = parseZone(me?.timeZone ?? detectBrowserZone());
  const hour12 = me?.timeFormat === 'H12';
  const locale = browserLocale();
  const tomorrow = addDays(localDateOf(now(), zone), 1);
  const nextKey = React.useRef(1);
  const firstRow = (): WindowRow => ({ key: 0, day: tomorrow, from: '09:00', to: '12:00' });

  const [title, setTitle] = React.useState('');
  const [duration, setDuration] = React.useState(30);
  const [location, setLocation] = React.useState<EditableLocation | null>(null);
  const [baseId, setBaseId] = React.useState('');
  const [rows, setRows] = React.useState<WindowRow[]>(() => [firstRow()]);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [created, setCreated] = React.useState<CreatedOneOff>();

  const close = (next: boolean) => {
    if (!next) {
      setTitle('');
      setDuration(30);
      setLocation(null);
      setBaseId('');
      setRows([firstRow()]);
      setErrors({});
      setCreated(undefined);
      create.reset();
    }
    onOpenChange(next);
  };

  const updateRow = (key: number, patch: Partial<WindowRow>) => {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };

  const addRow = () => {
    const last = rows.at(-1);
    const key = nextKey.current;
    nextKey.current += 1;
    setRows((current) => [
      ...current,
      {
        key,
        day: last === undefined ? tomorrow : addDays(parseLocalDate(last.day), 1),
        from: '09:00',
        to: '12:00',
      },
    ]);
  };

  const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrors({});
    let place: OneOffCreate['location'] = null;
    if (location !== null) {
      const parsed = locationSchema.safeParse(compactLocation(location));
      if (!parsed.success) {
        setErrors({ location: 'Fill in the details of the place' });
        return;
      }
      place = parsed.data;
    }
    const windows: TimeWindow[] = rows.map((row) => ({
      startUtc: instantOf(row.day, row.from, zone),
      endUtc: instantOf(row.day, row.to, zone),
    }));
    const body: OneOffCreate = {
      title: title.trim(),
      durationMin: duration,
      location: place,
      windows,
      ...(baseId === '' ? {} : { baseEventTypeId: baseId }),
    };
    create.mutate(body, {
      onSuccess: (result) => {
        setCreated(result);
        navigator.clipboard.writeText(result.url).then(
          () => toast.success('Meeting link created and copied'),
          () => toast.success('Meeting link created'),
        );
      },
      onError: (error) => {
        setErrors(serverFieldErrors(error));
      },
    });
  };

  const formError =
    create.isError &&
    !(create.error instanceof ApiError && create.error.code === 'VALIDATION_FAILED')
      ? formErrorMessage(create.error)
      : undefined;

  const timeOf = (iso: string) => formatSlotTime(iso, zone, hour12, locale);
  /** The free parts of one picked window, as the API computed them. */
  const freeIn = (window: TimeWindow) =>
    (created?.effectiveWindows ?? []).filter(
      (free) =>
        fromIsoUtc(free.startUtc) < fromIsoUtc(window.endUtc) &&
        fromIsoUtc(window.startUtc) < fromIsoUtc(free.endUtc),
    );

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {created === undefined ? 'New one-off meeting' : 'Your meeting link is ready'}
          </DialogTitle>
          <DialogDescription>
            {created === undefined
              ? 'A private link for one person, with its own title and length, bookable only in the times you pick.'
              : 'It is copied. It books once, inside the free part of your windows.'}
          </DialogDescription>
        </DialogHeader>

        {created === undefined ? (
          <form noValidate onSubmit={submit} className="space-y-5">
            <FormAlert message={formError} />
            <TextField
              id="one-off-title"
              label="Title"
              placeholder="Coffee with Priya"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
              }}
              error={errors.title}
            />

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Duration</legend>
              <div className="flex flex-wrap items-center gap-2">
                {QUICK_DURATIONS.map((minutes) => (
                  <Button
                    key={minutes}
                    type="button"
                    size="sm"
                    variant={duration === minutes ? 'default' : 'outline'}
                    aria-pressed={duration === minutes}
                    onClick={() => {
                      setDuration(minutes);
                    }}
                  >
                    {minutes} min
                  </Button>
                ))}
                <Label htmlFor="one-off-minutes" className="sr-only">
                  Minutes
                </Label>
                <Input
                  id="one-off-minutes"
                  type="number"
                  min={5}
                  max={720}
                  className="w-24"
                  value={duration}
                  onChange={(event) => {
                    setDuration(Number(event.target.value));
                  }}
                />
              </div>
              {errors.durationMin && (
                <p className="text-sm text-destructive">{errors.durationMin}</p>
              )}
            </fieldset>

            <div className="space-y-2">
              <Label htmlFor="one-off-where">Where</Label>
              <select
                id="one-off-where"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                value={location?.kind ?? ''}
                onChange={(event) => {
                  const kind = event.target.value;
                  setLocation(kind === '' ? null : blankLocation(kind as LocationKind));
                }}
              >
                <option value="">Decide later (share details yourself)</option>
                {KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {LOCATION_LABELS[kind]}
                  </option>
                ))}
              </select>
              {location !== null && (
                <LocationFields
                  index={0}
                  location={location}
                  errorOf={() => undefined}
                  onChange={setLocation}
                />
              )}
              {errors.location && <p className="text-sm text-destructive">{errors.location}</p>}
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">When they can book</legend>
              <p className="text-xs text-muted-foreground">
                {`Times in ${zone}. Busy time inside a window is left out automatically.`}
              </p>
              <ul className="space-y-2">
                {rows.map((row, index) => {
                  const n = String(index + 1);
                  return (
                    <li key={row.key} className="flex flex-wrap items-end gap-2">
                      <div className="space-y-1">
                        <Label htmlFor={`window-${n}-day`} className="text-xs">
                          Day
                        </Label>
                        <Input
                          id={`window-${n}-day`}
                          type="date"
                          aria-label={`Window ${n} day`}
                          value={row.day}
                          onChange={(event) => {
                            updateRow(row.key, { day: event.target.value });
                          }}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`window-${n}-from`} className="text-xs">
                          From
                        </Label>
                        <Input
                          id={`window-${n}-from`}
                          type="time"
                          aria-label={`Window ${n} from`}
                          value={row.from}
                          onChange={(event) => {
                            updateRow(row.key, { from: event.target.value });
                          }}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`window-${n}-to`} className="text-xs">
                          To
                        </Label>
                        <Input
                          id={`window-${n}-to`}
                          type="time"
                          aria-label={`Window ${n} to`}
                          value={row.to}
                          onChange={(event) => {
                            updateRow(row.key, { to: event.target.value });
                          }}
                        />
                      </div>
                      {rows.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove window ${n}`}
                          onClick={() => {
                            setRows((current) => current.filter((item) => item.key !== row.key));
                          }}
                        >
                          <X aria-hidden="true" />
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
              <Button type="button" variant="outline" size="sm" onClick={addRow}>
                <Plus aria-hidden="true" />
                Add window
              </Button>
              {errors.windows && <p className="text-sm text-destructive">{errors.windows}</p>}
            </fieldset>

            <div className="space-y-2">
              <Label htmlFor="one-off-base">Settings from (optional)</Label>
              <select
                id="one-off-base"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
                value={baseId}
                onChange={(event) => {
                  setBaseId(event.target.value);
                }}
              >
                <option value="">Defaults (name and email only)</option>
                {(events.data ?? [])
                  .filter((event) => event.active)
                  .map((event) => (
                    <option key={event.id} value={event.id}>
                      {event.title}
                    </option>
                  ))}
              </select>
              <p className="text-xs text-muted-foreground">
                Copies buffers, notice, guests, reminders and questions from that event.
              </p>
              {errors.baseEventTypeId && (
                <p className="text-sm text-destructive">{errors.baseEventTypeId}</p>
              )}
            </div>

            <DialogFooter>
              <Button type="submit" disabled={create.isPending || title.trim() === ''}>
                Create meeting link
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <input
                readOnly
                aria-label="One-off meeting link"
                value={created.url}
                className="flex h-9 min-w-0 flex-1 rounded-md border border-input bg-transparent px-3 text-sm"
                onFocus={(event) => {
                  event.currentTarget.select();
                }}
              />
              <CopyLinkButton url={created.url} title="this one-off meeting" />
            </div>
            <ul aria-label="Your windows" className="space-y-2 text-sm">
              {(created.windows ?? []).map((window) => {
                const free = freeIn(window);
                const day = longDate(localDateOf(fromIsoUtc(window.startUtc), zone), locale);
                return (
                  <li key={window.startUtc} className="rounded-md border p-2">
                    <p className="font-medium">
                      {`${day}, ${timeOf(window.startUtc)} – ${timeOf(window.endUtc)}`}
                    </p>
                    {free.length === 0 ? (
                      <p className="text-destructive">No free time in this window right now.</p>
                    ) : (
                      <p className="text-muted-foreground">
                        {`Free: ${free.map((part) => `${timeOf(part.startUtc)} – ${timeOf(part.endUtc)}`).join(', ')}`}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
