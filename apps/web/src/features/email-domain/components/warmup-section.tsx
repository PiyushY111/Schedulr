import { useQuery } from '@tanstack/react-query';
import * as React from 'react';

import { warmupScheduleSchema } from '@scheduler/shared';
import type { WarmupView } from '@scheduler/shared';
import { Button, Skeleton, toast } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useSetWarmup, warmupQuery } from '../api.ts';

import { DomainSection } from './section.tsx';

const GROUP_LABEL: Record<string, string> = {
  gmail: 'Gmail',
  outlook: 'Outlook',
  yahoo: 'Yahoo',
  apple: 'Apple',
  other: 'Others',
};

function ScheduleEditor({ domainId, view }: { domainId: string; view: WarmupView }) {
  const save = useSetWarmup(domainId);
  const [text, setText] = React.useState(() => JSON.stringify(view.schedule, null, 2));
  const [error, setError] = React.useState<string | null>(null);

  const submit = (event: React.SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      setError('Not valid JSON.');
      return;
    }
    const parsed = warmupScheduleSchema.safeParse(json);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Not a valid schedule.');
      return;
    }
    setError(null);
    save.mutate(parsed.data, {
      onSuccess: () => toast.success('Warm-up schedule saved'),
      onError: (failure) => toast.error(formErrorMessage(failure)),
    });
  };

  return (
    <details className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Edit schedule (advanced)</summary>
      <form className="mt-2 space-y-2" onSubmit={submit} noValidate>
        <label htmlFor="warmup-schedule" className="block text-xs text-muted-foreground">
          Daily cap per provider from each day on; days increase, caps never go down.
        </label>
        <textarea
          id="warmup-schedule"
          rows={10}
          className="block w-full rounded-md border bg-background px-2 py-1 font-mono text-xs"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
        {error !== null && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" size="sm" disabled={save.isPending}>
          Save schedule
        </Button>
      </form>
    </details>
  );
}

/** 7. Warm-up: day N, today's sends per provider against the cap, the schedule. */
export function WarmupSection({ domainId }: { domainId: string }) {
  const warmup = useQuery(warmupQuery(domainId));
  return (
    <DomainSection
      id="warmup"
      title="Warm-up"
      description="New sending domains ramp up daily volume per provider. Booking emails keep 20 % of each cap; sign-in emails and alerts are never held back."
    >
      {warmup.isPending ? (
        <Skeleton className="h-32 w-full" aria-label="Loading warm-up" />
      ) : warmup.isError ? (
        <FormAlert message={formErrorMessage(warmup.error)} />
      ) : (
        <>
          <p className="text-sm">
            {warmup.data.day === null
              ? 'Warm-up has not started.'
              : warmup.data.cap === null
                ? `Warm-up finished (day ${String(warmup.data.day)}): no daily cap.`
                : `Day ${String(warmup.data.day)} of ${String(warmup.data.unlimitedFromDay - 1)}: up to ${String(warmup.data.cap)} emails per provider today (${String(warmup.data.nonTransactionalCap)} for reminders and digests).`}
          </p>
          {warmup.data.cap !== null && (
            <ul className="space-y-2">
              {warmup.data.usage.map(({ group, sent }) => {
                const cap = warmup.data.cap ?? 1;
                const label = GROUP_LABEL[group] ?? group;
                return (
                  <li key={group} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span>{label}</span>
                      <span>
                        {sent} / {cap}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={`${label}: sent today`}
                      aria-valuemin={0}
                      aria-valuemax={cap}
                      aria-valuenow={Math.min(sent, cap)}
                      className="h-2 overflow-hidden rounded-full bg-muted"
                    >
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${String(Math.min(100, (sent / cap) * 100))}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <ScheduleEditor domainId={domainId} view={warmup.data} />
        </>
      )}
    </DomainSection>
  );
}
