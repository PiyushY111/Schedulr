import { useQuery } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import * as React from 'react';
import { Link } from 'react-router-dom';

import { COLLECTIVE_MIN_HOSTS } from '@scheduler/shared';
import type { EventHosts, HostMode, TeamMember } from '@scheduler/shared';
import { Avatar, Button, Skeleton, toast } from '@scheduler/ui';

import { FormAlert } from '../../../../components/form-field.tsx';
import { formErrorMessage } from '../../../../lib/form-errors.ts';
import { teamQueryOptions } from '../../../team/api.ts';
import {
  eventHostsQueryOptions,
  useResetFairness,
  useSaveEventHosts,
} from '../../api/event-hosts.ts';

const MODES: { value: HostMode; label: string; hint: string }[] = [
  { value: 'ONE_ON_ONE', label: 'Just me', hint: 'You host every booking yourself.' },
  {
    value: 'COLLECTIVE',
    label: 'Collective',
    hint: 'Everyone you pick attends. Invitees only see times when all of you are free.',
  },
  {
    value: 'ROUND_ROBIN',
    label: 'Round robin',
    hint: 'One host per booking. Invitees see a time while anyone is free; it goes to the fairest pick.',
  },
];

/** Round robin: only the highest priority that is free takes bookings. */
const PRIORITIES = [
  { value: 3, label: 'High' },
  { value: 2, label: 'Medium' },
  { value: 1, label: 'Low' },
] as const;
const DEFAULT_SETTINGS = { priority: 2, weight: 100 };
const WEIGHT_MIN = 1;
const WEIGHT_MAX = 1000;

interface HostSettings {
  priority: number;
  weight: number;
}

interface HostsFormProps {
  eventTypeId: string;
  current: EventHosts;
  members: TeamMember[];
}

const modeOf = (kind: EventHosts['kind']): HostMode =>
  kind === 'COLLECTIVE' || kind === 'ROUND_ROBIN' ? kind : 'ONE_ON_ONE';

function HostsForm({ eventTypeId, current, members }: HostsFormProps) {
  const save = useSaveEventHosts(eventTypeId);
  const reset = useResetFairness(eventTypeId);
  const [mode, setMode] = React.useState<HostMode>(modeOf(current.kind));
  const [picked, setPicked] = React.useState<ReadonlyMap<string, HostSettings>>(
    () =>
      new Map(
        current.hosts
          .filter((host) => host.active)
          .map((host) => [host.userId, { priority: host.priority, weight: host.weight }]),
      ),
  );
  const seated = current.kind === 'GROUP';
  const roundRobin = mode === 'ROUND_ROBIN';
  const tooFew = mode !== 'ONE_ON_ONE' && picked.size < COLLECTIVE_MIN_HOSTS;
  const badWeight = [...picked.values()].some(
    ({ weight }) => !Number.isInteger(weight) || weight < WEIGHT_MIN || weight > WEIGHT_MAX,
  );

  const toggle = (userId: string) => {
    setPicked((previous) => {
      const next = new Map(previous);
      if (next.has(userId)) next.delete(userId);
      else next.set(userId, DEFAULT_SETTINGS);
      return next;
    });
  };

  const change = (userId: string, patch: Partial<HostSettings>) => {
    setPicked((previous) => {
      const before = previous.get(userId);
      if (before === undefined) return previous;
      return new Map(previous).set(userId, { ...before, ...patch });
    });
  };

  const submit = () => {
    const hosts =
      mode === 'ONE_ON_ONE'
        ? []
        : members.flatMap((member) => {
            const settings = picked.get(member.id);
            if (settings === undefined) return [];
            return [{ userId: member.id, ...(roundRobin ? settings : {}) }];
          });
    save.mutate({ kind: mode, hosts }, { onSuccess: () => toast.success('Hosts saved') });
  };

  const hint = tooFew
    ? `Choose at least ${String(COLLECTIVE_MIN_HOSTS)} hosts.`
    : badWeight
      ? `Use a weight from ${String(WEIGHT_MIN)} to ${String(WEIGHT_MAX)}.`
      : roundRobin
        ? 'Higher priority hosts get bookings first; weights share them out (50 vs 25 = twice as many).'
        : 'Each host books on their own schedule and calendar.';

  return (
    <div className="space-y-6">
      {seated && (
        <FormAlert message="This event has group seats. Turn seats off (Invitee options) before adding hosts." />
      )}
      <FormAlert message={save.isError ? formErrorMessage(save.error) : undefined} />
      <fieldset className="space-y-2" disabled={seated}>
        <legend className="mb-2 text-sm font-semibold">Who hosts this event</legend>
        {MODES.map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-[:checked]:border-primary"
          >
            <input
              type="radio"
              name="host-mode"
              value={option.value}
              checked={mode === option.value}
              onChange={() => {
                setMode(option.value);
              }}
              className="mt-1"
            />
            <span className="text-sm font-medium">
              {option.label}
              <span className="block font-normal text-muted-foreground">{option.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {mode !== 'ONE_ON_ONE' && (
        <fieldset className="space-y-2" disabled={seated}>
          <legend className="mb-2 text-sm font-semibold">Hosts</legend>
          <ul className="divide-y rounded-xl border">
            {members.map((member) => {
              const settings = picked.get(member.id);
              return (
                <li key={member.id} className="flex flex-wrap items-center gap-3 p-3">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                    <input
                      type="checkbox"
                      checked={settings !== undefined}
                      onChange={() => {
                        toggle(member.id);
                      }}
                    />
                    <Avatar
                      src={member.avatarUrl}
                      name={member.name}
                      decorative
                      className="h-8 w-8 text-xs"
                    />
                    <span className="min-w-0 truncate text-sm font-medium">
                      {member.name}
                      {member.role === 'OWNER' ? ' (you)' : ''}
                      <span className="block truncate text-xs font-normal text-muted-foreground">
                        {member.email}
                      </span>
                    </span>
                  </label>
                  {roundRobin && settings !== undefined && (
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`Priority of ${member.name}`}
                        className="h-9 rounded-md border bg-background px-2 text-sm"
                        value={settings.priority}
                        onChange={(event) => {
                          change(member.id, { priority: Number(event.target.value) });
                        }}
                      >
                        {PRIORITIES.map((priority) => (
                          <option key={priority.value} value={priority.value}>
                            {priority.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        aria-label={`Weight of ${member.name}`}
                        className="h-9 w-20 rounded-md border bg-background px-2 text-sm"
                        min={WEIGHT_MIN}
                        max={WEIGHT_MAX}
                        value={settings.weight}
                        onChange={(event) => {
                          change(member.id, { weight: Number(event.target.value) });
                        }}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {hint}
          </p>
        </fieldset>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          onClick={submit}
          disabled={seated || tooFew || badWeight || save.isPending}
        >
          {save.isPending ? 'Saving…' : 'Save hosts'}
        </Button>
        {current.kind === 'ROUND_ROBIN' && (
          <Button
            type="button"
            variant="outline"
            disabled={reset.isPending}
            onClick={() => {
              reset.mutate(undefined, {
                onSuccess: () => toast.success('Fairness reset: counting starts now'),
                onError: (error) => toast.error(formErrorMessage(error)),
              });
            }}
          >
            Reset fairness
          </Button>
        )}
      </div>
    </div>
  );
}

/** Phase 13 M2/M3: who hosts the event. Saves on its own, like Questions. */
export function HostsTab({ eventTypeId }: { eventTypeId: string }) {
  const hosts = useQuery(eventHostsQueryOptions(eventTypeId));
  const team = useQuery(teamQueryOptions);

  if (hosts.isError || team.isError) {
    return <FormAlert message={formErrorMessage(hosts.error ?? team.error)} />;
  }
  if (hosts.data === undefined || team.data === undefined) {
    return (
      <div role="status" aria-label="Loading hosts">
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    );
  }
  if (team.data.members.length < COLLECTIVE_MIN_HOSTS) {
    return (
      <div className="flex flex-col items-start gap-3">
        <Users className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
        <p className="text-sm">
          Host this event together with co-hosts: invite them first, then pick who attends.
        </p>
        <Button asChild variant="outline" size="sm">
          <Link to="/app/settings/team">Invite co-hosts</Link>
        </Button>
      </div>
    );
  }
  return <HostsForm eventTypeId={eventTypeId} current={hosts.data} members={team.data.members} />;
}
