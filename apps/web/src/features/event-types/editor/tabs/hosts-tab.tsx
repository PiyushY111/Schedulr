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
import { eventHostsQueryOptions, useSaveEventHosts } from '../../api/event-hosts.ts';

const MODES: { value: HostMode; label: string; hint: string }[] = [
  { value: 'ONE_ON_ONE', label: 'Just me', hint: 'You host every booking yourself.' },
  {
    value: 'COLLECTIVE',
    label: 'Collective',
    hint: 'Everyone you pick attends. Invitees only see times when all of you are free.',
  },
];

interface HostsFormProps {
  eventTypeId: string;
  current: EventHosts;
  members: TeamMember[];
}

function HostsForm({ eventTypeId, current, members }: HostsFormProps) {
  const save = useSaveEventHosts(eventTypeId);
  const [mode, setMode] = React.useState<HostMode>(
    current.kind === 'COLLECTIVE' ? 'COLLECTIVE' : 'ONE_ON_ONE',
  );
  const [picked, setPicked] = React.useState<ReadonlySet<string>>(
    () => new Set(current.hosts.filter((host) => host.active).map((host) => host.userId)),
  );
  const seated = current.kind === 'GROUP';
  const tooFew = mode === 'COLLECTIVE' && picked.size < COLLECTIVE_MIN_HOSTS;

  const toggle = (userId: string) => {
    setPicked((previous) => {
      const next = new Set(previous);
      if (next.has(userId)) next.delete(userId);
      else next.add(userId);
      return next;
    });
  };

  const submit = () => {
    const hosts =
      mode === 'ONE_ON_ONE'
        ? []
        : members
            .filter((member) => picked.has(member.id))
            .map((member) => ({ userId: member.id }));
    save.mutate({ kind: mode, hosts }, { onSuccess: () => toast.success('Hosts saved') });
  };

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
      {mode === 'COLLECTIVE' && (
        <fieldset className="space-y-2" disabled={seated}>
          <legend className="mb-2 text-sm font-semibold">Hosts</legend>
          <ul className="divide-y rounded-xl border">
            {members.map((member) => (
              <li key={member.id}>
                <label className="flex cursor-pointer items-center gap-3 p-3">
                  <input
                    type="checkbox"
                    checked={picked.has(member.id)}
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
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {member.name}
                      {member.role === 'OWNER' ? ' (you)' : ''}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {member.email}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {tooFew
              ? `Choose at least ${String(COLLECTIVE_MIN_HOSTS)} hosts.`
              : 'Each host books on their own schedule and calendar.'}
          </p>
        </fieldset>
      )}
      <Button type="button" onClick={submit} disabled={seated || tooFew || save.isPending}>
        {save.isPending ? 'Saving…' : 'Save hosts'}
      </Button>
    </div>
  );
}

/** Phase 13 M2: who hosts the event. Saves on its own, like Questions. */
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
