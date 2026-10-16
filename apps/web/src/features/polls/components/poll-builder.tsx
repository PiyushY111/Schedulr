import { useQuery } from '@tanstack/react-query';
import * as React from 'react';

import { locationSchema, POLL_DEADLINE_GAP_MIN, POLL_MIN_OPTIONS } from '@scheduler/shared';
import type { CreatedPoll, LocationKind, PollCreate } from '@scheduler/shared';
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
  Switch,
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
} from '../../../lib/time.ts';
import { wallTimeToIso } from '../../../lib/wall-time.ts';
import { meQueryOptions } from '../../auth/api.ts';
import { browserLocale, dayHeading } from '../../booking/lib/format.ts';
import { CopyLinkButton } from '../../event-types/components/copy-link-button.tsx';
import {
  blankLocation,
  compactLocation,
  LOCATION_LABELS,
} from '../../event-types/components/location-editor/labels.ts';
import type { EditableLocation } from '../../event-types/components/location-editor/labels.ts';
import { LocationFields } from '../../event-types/components/location-editor/location-fields.tsx';
import { useCreatePoll } from '../api/polls.ts';

import { InviteList } from './invite-list.tsx';
import type { InviteRow } from './invite-list.tsx';
import { OptionPicker } from './option-picker.tsx';

const QUICK_DURATIONS = [15, 30, 45, 60] as const;
const KINDS = Object.keys(LOCATION_LABELS) as LocationKind[];
const STEPS = ['details', 'times', 'people', 'review'] as const;
type Step = (typeof STEPS)[number];
const STEP_TITLES: Record<Step, string> = {
  details: 'Details',
  times: 'Times',
  people: 'People',
  review: 'Review',
};

/** Which step shows a server field error. */
const STEP_OF_FIELD: Record<string, Step> = { options: 'times', invitees: 'people' };

interface PollBuilderProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Phase 11 M4 "New poll": details, 3–10 times, optional invitees, review; then the share link.
 * The API checks every time is free right now and names any it refuses.
 */
export function PollBuilder({ open, onOpenChange }: PollBuilderProps) {
  const { data: me } = useQuery(meQueryOptions);
  const create = useCreatePoll();
  const zone = parseZone(me?.timeZone ?? detectBrowserZone());
  const today = localDateOf(now(), zone);
  const nextKey = React.useRef(10);

  const [step, setStep] = React.useState<Step>('details');
  const [title, setTitle] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [duration, setDuration] = React.useState(30);
  const [location, setLocation] = React.useState<EditableLocation | null>(null);
  const [deadlineDay, setDeadlineDay] = React.useState<string>(() =>
    addDays(parseLocalDate(today), 1),
  );
  const [deadlineTime, setDeadlineTime] = React.useState('18:00');
  const [holdSlots, setHoldSlots] = React.useState(false);
  const [showVoterNames, setShowVoterNames] = React.useState(true);
  /** Chosen starts (ISO instants) from the free-slot picker. */
  const [options, setOptions] = React.useState<string[]>([]);
  const [weekStart, setWeekStart] = React.useState<string>('');
  const [invitees, setInvitees] = React.useState<InviteRow[]>([]);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [unavailable, setUnavailable] = React.useState<ReadonlySet<string>>(new Set());
  const [created, setCreated] = React.useState<CreatedPoll>();

  const key = () => {
    nextKey.current += 1;
    return nextKey.current;
  };

  const close = (next: boolean) => {
    if (!next) {
      setStep('details');
      setTitle('');
      setDescription('');
      setDuration(30);
      setLocation(null);
      setHoldSlots(false);
      setShowVoterNames(true);
      setOptions([]);
      setWeekStart('');
      setInvitees([]);
      setErrors({});
      setUnavailable(new Set());
      setCreated(undefined);
      create.reset();
    }
    onOpenChange(next);
  };

  /** The request body, or a local error message for the step that needs fixing. */
  function bodyOf(): PollCreate | { step: Step; field: string; message: string } {
    let place: PollCreate['location'] = null;
    if (location !== null) {
      const parsed = locationSchema.safeParse(compactLocation(location));
      if (!parsed.success)
        return { step: 'details', field: 'location', message: 'Fill in the details of the place' };
      place = parsed.data;
    }
    const people = invitees.filter((row) => row.name.trim() !== '' || row.email.trim() !== '');
    return {
      title: title.trim(),
      ...(description.trim() === '' ? {} : { description: description.trim() }),
      durationMin: duration,
      location: place,
      timeZone: zone,
      deadline: wallTimeToIso(deadlineDay, deadlineTime, zone),
      holdSlots,
      showVoterNames,
      options: options.map((startUtc) => ({ startUtc })),
      invitees: people.map((row) => ({ name: row.name.trim(), email: row.email.trim() })),
    };
  }

  const submit = () => {
    setErrors({});
    setUnavailable(new Set());
    const body = bodyOf();
    if ('step' in body) {
      setErrors({ [body.field]: body.message });
      setStep(body.step);
      return;
    }
    create.mutate(body, {
      onSuccess: (poll) => {
        setCreated(poll);
        navigator.clipboard.writeText(poll.url).then(
          () => toast.success('Poll created and link copied'),
          () => toast.success('Poll created'),
        );
      },
      onError: (error) => {
        if (error instanceof ApiError && error.code === 'SLOT_UNAVAILABLE') {
          const refused = (error.details as { unavailable?: { startUtc: string }[] } | undefined)
            ?.unavailable;
          setUnavailable(new Set((refused ?? []).map((item) => item.startUtc)));
          setErrors({ options: error.message });
          setStep('times');
          return;
        }
        const fields = serverFieldErrors(error);
        setErrors(fields);
        const first = Object.keys(fields)[0];
        if (first !== undefined) setStep(STEP_OF_FIELD[first] ?? 'details');
      },
    });
  };

  const formError =
    create.isError &&
    !(
      create.error instanceof ApiError &&
      ['VALIDATION_FAILED', 'SLOT_UNAVAILABLE'].includes(create.error.code)
    )
      ? formErrorMessage(create.error)
      : undefined;

  const stepIndex = STEPS.indexOf(step);
  const hour12 = me?.timeFormat === 'H12';
  const locale = browserLocale();
  const earliestStart =
    fromIsoUtc(wallTimeToIso(deadlineDay, deadlineTime, zone)) + POLL_DEADLINE_GAP_MIN * 60_000;
  /** The times step needs 3–10 picks before moving on. */
  const blocked = step === 'times' && options.length < POLL_MIN_OPTIONS;
  const back = () => {
    setStep(STEPS[Math.max(0, stepIndex - 1)] ?? 'details');
  };
  const next = () => {
    setStep(STEPS[Math.min(STEPS.length - 1, stepIndex + 1)] ?? 'review');
  };

  if (created !== undefined) {
    return (
      <Dialog open={open} onOpenChange={close}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Your poll is ready</DialogTitle>
            <DialogDescription>
              The link is copied. Share it with everyone who should vote
              {created.voterCount > 0
                ? `; ${String(created.voterCount)} invitations are on their way`
                : ''}
              .
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <input
              readOnly
              aria-label="Poll link"
              value={created.url}
              className="flex h-9 min-w-0 flex-1 rounded-md border border-input bg-transparent px-3 text-sm"
              onFocus={(event) => {
                event.currentTarget.select();
              }}
            />
            <CopyLinkButton url={created.url} title="this poll" />
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New poll</DialogTitle>
          <DialogDescription>
            {`Step ${String(stepIndex + 1)} of ${String(STEPS.length)}: ${STEP_TITLES[step]}`}
          </DialogDescription>
        </DialogHeader>
        <FormAlert message={formError} />

        {step === 'details' && (
          <div className="space-y-4">
            <TextField
              id="poll-title"
              label="Title"
              placeholder="Quarterly planning"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
              }}
              error={errors.title}
            />
            <div className="space-y-1.5">
              <Label htmlFor="poll-description">Description (optional)</Label>
              <textarea
                id="poll-description"
                rows={3}
                className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
                value={description}
                onChange={(event) => {
                  setDescription(event.target.value);
                }}
              />
            </div>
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
                <Label htmlFor="poll-minutes" className="sr-only">
                  Minutes
                </Label>
                <Input
                  id="poll-minutes"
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
              <Label htmlFor="poll-where">Where</Label>
              <select
                id="poll-where"
                className="native-select flex h-10 w-full rounded-lg border border-input bg-card pl-3 pr-10 text-sm"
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
              <legend className="text-sm font-medium">{`Voting closes (${zone})`}</legend>
              <div className="flex flex-wrap gap-2">
                <Input
                  type="date"
                  aria-label="Voting closes on"
                  className="w-auto"
                  value={deadlineDay}
                  onChange={(event) => {
                    setDeadlineDay(event.target.value);
                  }}
                />
                <Input
                  type="time"
                  aria-label="Voting closes at"
                  className="w-auto"
                  value={deadlineTime}
                  onChange={(event) => {
                    setDeadlineTime(event.target.value);
                  }}
                />
              </div>
              {errors.deadline && <p className="text-sm text-destructive">{errors.deadline}</p>}
            </fieldset>
            <div className="flex items-start justify-between gap-4 rounded-md border p-3">
              <div className="space-y-1">
                <Label htmlFor="poll-hold">Hold these times until voting closes</Label>
                <p className="text-xs text-muted-foreground">
                  Nobody else can book them on your booking pages meanwhile. You can still book over
                  a hold yourself.
                </p>
              </div>
              <Switch id="poll-hold" checked={holdSlots} onCheckedChange={setHoldSlots} />
            </div>
            <div className="flex items-start justify-between gap-4 rounded-md border p-3">
              <div className="space-y-1">
                <Label htmlFor="poll-names">Show voters’ names</Label>
                <p className="text-xs text-muted-foreground">
                  Otherwise voters see only how many people chose each time.
                </p>
              </div>
              <Switch
                id="poll-names"
                checked={showVoterNames}
                onCheckedChange={setShowVoterNames}
              />
            </div>
          </div>
        )}

        {step === 'times' && (
          <OptionPicker
            selected={options}
            onChange={(next) => {
              setOptions(next);
              setUnavailable(new Set([...unavailable].filter((iso) => next.includes(iso))));
            }}
            zone={zone}
            hour12={hour12}
            durationMin={duration}
            firstDay={deadlineDay}
            earliestStart={earliestStart}
            unavailable={unavailable}
            error={errors.options}
            weekStart={weekStart === '' || weekStart < deadlineDay ? deadlineDay : weekStart}
            onWeekChange={setWeekStart}
          />
        )}

        {step === 'people' && (
          <InviteList
            rows={invitees}
            onChange={setInvitees}
            onAdd={() => {
              setInvitees([...invitees, { key: key(), name: '', email: '' }]);
            }}
            error={errors.invitees}
          />
        )}

        {step === 'review' && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Title</dt>
            <dd>{title.trim() === '' ? '—' : title.trim()}</dd>
            <dt className="text-muted-foreground">Duration</dt>
            <dd>{`${String(duration)} min`}</dd>
            <dt className="text-muted-foreground">Where</dt>
            <dd>{location === null ? 'Decided later' : LOCATION_LABELS[location.kind]}</dd>
            <dt className="text-muted-foreground">Voting closes</dt>
            <dd>{`${deadlineDay} ${deadlineTime}`}</dd>
            <dt className="text-muted-foreground">Times</dt>
            <dd>
              {[...options]
                .sort()
                .map(
                  (iso) =>
                    `${dayHeading(localDateOf(fromIsoUtc(iso), zone), locale)} ${formatSlotTime(iso, zone, hour12, locale)}`,
                )
                .join(', ')}
            </dd>
            <dt className="text-muted-foreground">Invited</dt>
            <dd>{invitees.length === 0 ? 'Nobody (share the link)' : String(invitees.length)}</dd>
            <dt className="text-muted-foreground">Holds</dt>
            <dd>{holdSlots ? 'Held until voting closes' : 'Not held'}</dd>
          </dl>
        )}

        <DialogFooter className="gap-2">
          {stepIndex > 0 && (
            <Button type="button" variant="outline" onClick={back}>
              Back
            </Button>
          )}
          {step === 'review' ? (
            <Button
              type="button"
              disabled={create.isPending || title.trim() === ''}
              onClick={submit}
            >
              Create poll
            </Button>
          ) : (
            <Button type="button" disabled={blocked} onClick={next}>
              Next
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
