import { useQuery } from '@tanstack/react-query';
import * as React from 'react';

import type { BotCheck, PollChoice, PublicPollView, VoteView } from '@scheduler/shared';
import { Alert, Button, Card, CardContent, Skeleton } from '@scheduler/ui';

import { FormAlert, TextField } from '../../../components/form-field.tsx';
import { usePreferredZone } from '../../../components/time-zone-picker/index.ts';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage, serverFieldErrors } from '../../../lib/form-errors.ts';
import { formatSlotTime, fromIsoUtc, localDateOf, parseZone } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { HoneypotField } from '../../booking/components/honeypot-field.tsx';
import { TimeZoneSelect } from '../../booking/components/time-zone-select.tsx';
import { TurnstileWidget } from '../../booking/components/turnstile-widget.tsx';
import { usePreferredTimeFormat } from '../../booking/hooks/use-time-format.ts';
import { browserLocale, dayHeading } from '../../booking/lib/format.ts';
import { ownVoteQuery, useUpdateVote, useVote } from '../api/polls.ts';

import { ChoiceGroup } from './choice-group.tsx';

type Choices = Record<string, PollChoice>;

interface PollPageProps {
  token: string;
  poll: PublicPollView;
  /** Edit mode (`/p/:token/v/:editToken`): the voter's own link. */
  editToken?: string | undefined;
}

/** Options grouped by the viewer's local day, in order. */
function byDay(poll: PublicPollView, zone: IanaZone) {
  const days = new Map<string, PublicPollView['options']>();
  for (const option of poll.options) {
    const day = localDateOf(fromIsoUtc(option.startUtc), zone);
    days.set(day, [...(days.get(day) ?? []), option]);
  }
  return [...days.entries()];
}

function Thanks({ vote }: { vote: VoteView }) {
  return (
    <div
      role="status"
      className="space-y-3 rounded-md border border-emerald-600/40 bg-emerald-50 p-4 dark:bg-emerald-950/30"
    >
      <p className="font-medium">Thanks, {vote.name}. Your answers are saved.</p>
      <p className="text-sm">
        We emailed you a link to change them until voting closes. You can also bookmark it:
      </p>
      <a href={vote.editUrl} className="break-all text-sm font-medium text-primary underline">
        {vote.editUrl}
      </a>
    </div>
  );
}

/**
 * `/p/:token` and `/p/:token/v/:editToken`: one row per time with a Yes / If needed / No control,
 * the counts so far (and names, when the owner shows them), then name + email (new voters only).
 */
export function PollPage({ token, poll, editToken }: PollPageProps) {
  const locale = browserLocale();
  const [storedZone, storeZone] = usePreferredZone();
  const [format] = usePreferredTimeFormat();
  const zone = parseZone(storedZone);
  const hour12 = format === '12';
  const own = useQuery({
    ...ownVoteQuery(token, editToken ?? ''),
    enabled: editToken !== undefined,
  });
  const vote = useVote(token);
  const update = useUpdateVote(token, editToken ?? '');
  /** Answers changed on this page; the rest come from the voter's saved ones (edit mode). */
  const [picked, setPicked] = React.useState<Choices>({});
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [formError, setFormError] = React.useState<string>();
  const [saved, setSaved] = React.useState<VoteView>();
  const [turnstileToken, setTurnstileToken] = React.useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = React.useState(0);
  const honeypot = React.useRef<HTMLInputElement>(null);
  const ownData = own.data;

  const savedChoices: Choices = Object.fromEntries(
    (ownData?.choices ?? []).map((item) => [item.optionId, item.choice]),
  );
  const choices: Choices = { ...savedChoices, ...picked };

  const botCheck = poll.botCheck ?? null;
  const time = (iso: string) => formatSlotTime(iso, zone, hour12, locale);
  const missing = poll.options.filter((option) => choices[option.id] === undefined).length;
  const pending = vote.isPending || update.isPending;
  const editing = editToken !== undefined;

  const botFields = (): BotCheck | undefined => {
    if (botCheck === null) return undefined;
    const website = honeypot.current?.value ?? '';
    return {
      formToken: botCheck.formToken,
      ...(turnstileToken === null ? {} : { turnstileToken }),
      ...(website === '' ? {} : { website }),
    };
  };

  const onError = (error: unknown) => {
    if (botCheck?.turnstileSiteKey) {
      setTurnstileToken(null);
      setTurnstileReset((count) => count + 1);
    }
    const fields = serverFieldErrors(error);
    if (Object.keys(fields).length > 0) {
      setErrors(fields);
      return;
    }
    setFormError(error instanceof ApiError ? error.message : formErrorMessage(error));
  };

  const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrors({});
    setFormError(undefined);
    if (missing > 0) {
      setFormError(`Answer every time (${String(missing)} left).`);
      return;
    }
    const answers = poll.options.map((option) => ({
      optionId: option.id,
      choice: choices[option.id] ?? 'NO',
    }));
    if (editing) {
      update.mutate({ choices: answers }, { onSuccess: setSaved, onError });
      return;
    }
    vote.mutate(
      { vote: { name: name.trim(), email: email.trim(), choices: answers }, bot: botFields() },
      { onSuccess: setSaved, onError },
    );
  };

  if (editing && own.isPending)
    return (
      <div aria-busy="true">
        <span className="sr-only">Loading…</span>
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  if (editing && own.isError)
    return <Alert variant="destructive">This edit link does not work any more.</Alert>;

  return (
    <Card className="shadow-lg">
      <CardContent className="space-y-6 p-4 sm:p-6">
        <header className="space-y-2">
          <p className="text-sm font-medium text-muted-foreground">{poll.hostName} asks</p>
          <h1 className="text-2xl font-bold tracking-tight">{poll.title}</h1>
          {poll.description && <p className="whitespace-pre-line text-sm">{poll.description}</p>}
          <p className="text-sm text-muted-foreground">
            {`${String(poll.durationMin)} min · voting closes ${dayHeading(localDateOf(fromIsoUtc(poll.deadline), zone), locale)}, ${time(poll.deadline)}`}
          </p>
        </header>

        <TimeZoneSelect zone={zone} fixed={false} onChange={storeZone} />

        {!poll.votingOpen && (
          <Alert>
            {poll.status === 'FINALIZED'
              ? 'A time was chosen. Everyone who voted gets an email.'
              : 'Voting has closed.'}
          </Alert>
        )}

        {saved !== undefined ? (
          <Thanks vote={saved} />
        ) : (
          <form noValidate onSubmit={submit} className="space-y-6">
            <FormAlert message={formError} />
            {byDay(poll, zone).map(([day, options]) => (
              <section key={day} aria-label={dayHeading(day, locale)} className="space-y-2">
                <h2 className="text-sm font-semibold">{dayHeading(day, locale)}</h2>
                <ul className="divide-y rounded-md border">
                  {options.map((option) => {
                    const label = `${dayHeading(day, locale)}, ${time(option.startUtc)} – ${time(option.endUtc)}`;
                    const names = option.voters
                      .filter((voter) => voter.choice !== 'NO')
                      .map((voter) => (voter.choice === 'YES' ? voter.name : `(${voter.name})`));
                    return (
                      <li
                        key={option.id}
                        className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">{`${time(option.startUtc)} – ${time(option.endUtc)}`}</p>
                          <p className="text-xs text-muted-foreground">
                            {`${String(option.counts.yes)} yes · ${String(option.counts.ifNeeded)} if needed`}
                            {names.length > 0 ? ` · ${names.join(', ')}` : ''}
                          </p>
                        </div>
                        <ChoiceGroup
                          name={`choice-${option.id}`}
                          label={label}
                          value={choices[option.id]}
                          disabled={!poll.votingOpen}
                          onChange={(choice) => {
                            setPicked((current) => ({ ...current, [option.id]: choice }));
                          }}
                        />
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}

            {poll.votingOpen && (
              <>
                {!editing && (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      id="poll-voter-name"
                      label="Name"
                      autoComplete="name"
                      value={name}
                      onChange={(event) => {
                        setName(event.target.value);
                      }}
                      error={errors.name}
                    />
                    <TextField
                      id="poll-voter-email"
                      label="Email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value);
                      }}
                      error={errors.email}
                    />
                  </div>
                )}
                {!editing && botCheck !== null && <HoneypotField ref={honeypot} />}
                {!editing && botCheck?.turnstileSiteKey && (
                  <TurnstileWidget
                    siteKey={botCheck.turnstileSiteKey}
                    cData="poll"
                    resetKey={turnstileReset}
                    onToken={setTurnstileToken}
                  />
                )}
                <Button type="submit" className="w-full sm:w-auto" disabled={pending}>
                  {editing ? 'Save my answers' : 'Send my answers'}
                </Button>
              </>
            )}
          </form>
        )}
      </CardContent>
    </Card>
  );
}
