import { useQuery } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import * as React from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';

import { answersSchemaFor, UTM_KEYS } from '@scheduler/routing';
import type { PublicRoutingForm, RoutingField, RoutingSubmit } from '@scheduler/routing';
import type { BotCheck } from '@scheduler/shared';
import { Button, Input, Label, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../components/form-field.tsx';
import { HoneypotField } from '../../features/booking/components/honeypot-field.tsx';
import { TurnstileWidget } from '../../features/booking/components/turnstile-widget.tsx';
import { publicRoutingQuery, useSubmitRouting } from '../../features/routing/api.ts';
import { LimitedMarkdown } from '../../features/routing/components/limited-markdown.tsx';
import { ApiError } from '../../lib/api-client.ts';
import { formErrorMessage } from '../../lib/form-errors.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';
import { NotFound } from '../not-found.tsx';

import { LoadError } from './load-error.tsx';

type Answers = Record<string, unknown>;

function FieldInput({
  field,
  value,
  error,
  onChange,
}: {
  field: RoutingField;
  value: unknown;
  error: string | undefined;
  onChange: (value: unknown) => void;
}) {
  const id = `answer-${field.id}`;
  const errorId = `${id}-error`;
  const common = {
    id,
    'aria-invalid': error === undefined ? undefined : true,
    'aria-describedby': error === undefined ? undefined : errorId,
    'aria-required': field.required,
  };
  const label = (
    <Label htmlFor={id}>
      {field.label}
      {field.required && <span aria-hidden="true"> *</span>}
    </Label>
  );
  const errorText =
    error === undefined ? null : (
      <p id={errorId} className="text-sm text-destructive">
        {error}
      </p>
    );
  if (field.type === 'SINGLE_SELECT' || field.type === 'MULTI_SELECT') {
    const multi = field.type === 'MULTI_SELECT';
    const chosen = new Set(
      Array.isArray(value) ? value.map(String) : typeof value === 'string' ? [value] : [],
    );
    return (
      <fieldset className="space-y-2" aria-describedby={common['aria-describedby']}>
        <legend className="text-sm font-medium">
          {field.label}
          {field.required && <span aria-hidden="true"> *</span>}
        </legend>
        {(field.options ?? []).map((option) => (
          <label key={option} className="flex items-center gap-2 text-sm">
            <input
              type={multi ? 'checkbox' : 'radio'}
              name={id}
              value={option}
              checked={chosen.has(option)}
              onChange={() => {
                if (!multi) {
                  onChange(option);
                  return;
                }
                const next = new Set(chosen);
                if (next.has(option)) next.delete(option);
                else next.add(option);
                onChange((field.options ?? []).filter((candidate) => next.has(candidate)));
              }}
            />
            {option}
          </label>
        ))}
        {errorText}
      </fieldset>
    );
  }
  const text = typeof value === 'string' ? value : '';
  return (
    <div className="space-y-1.5">
      {label}
      {field.type === 'LONG_TEXT' ? (
        <textarea
          {...common}
          className="min-h-24 w-full rounded-md border bg-background p-2 text-sm"
          value={text}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      ) : (
        <Input
          {...common}
          type={
            field.type === 'EMAIL'
              ? 'email'
              : field.type === 'PHONE'
                ? 'tel'
                : field.type === 'NUMBER'
                  ? 'number'
                  : 'text'
          }
          autoComplete={
            field.type === 'EMAIL' ? 'email' : field.type === 'PHONE' ? 'tel' : undefined
          }
          value={text}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      )}
      {errorText}
    </div>
  );
}

/** The visitor's own `utm_*` params, passed on only when the target asks for them. */
function utmOf(params: URLSearchParams): RoutingSubmit['utm'] {
  const entries = UTM_KEYS.flatMap((key) => {
    const value = params.get(key);
    return value === null || value === '' ? [] : [[key, value.slice(0, 200)] as const];
  });
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

function RoutingFormPage({
  username,
  slug,
  form,
  botCheck,
}: {
  username: string;
  slug: string;
  form: PublicRoutingForm;
  botCheck: { formToken: string; turnstileSiteKey: string | null } | null;
}) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const submit = useSubmitRouting(username, slug);
  const [answers, setAnswers] = React.useState<Answers>({});
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [message, setMessage] = React.useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = React.useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = React.useState(0);
  const honeypot = React.useRef<HTMLInputElement>(null);
  const schema = React.useMemo(() => answersSchemaFor(form.fields), [form.fields]);
  const turnstileSiteKey = botCheck?.turnstileSiteKey ?? null;
  const needsTurnstile = turnstileSiteKey !== null;

  if (message !== null) {
    return (
      <section aria-live="polite" className="rounded-xl border bg-card p-6">
        <LimitedMarkdown text={message} />
      </section>
    );
  }

  const bot = (): BotCheck | undefined => {
    if (botCheck === null) return undefined;
    const website = honeypot.current?.value ?? '';
    return {
      formToken: botCheck.formToken,
      ...(turnstileToken === null ? {} : { turnstileToken }),
      ...(website === '' ? {} : { website }),
    };
  };

  const onSubmit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = schema.safeParse(answers);
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? '');
        if (key !== '' && next[key] === undefined) next[key] = issue.message;
      }
      setErrors(next);
      const first = form.fields.find((field) => next[field.id] !== undefined);
      if (first !== undefined) document.getElementById(`answer-${first.id}`)?.focus();
      return;
    }
    setErrors({});
    const utm = utmOf(params);
    const check = bot();
    submit.mutate(
      {
        answers,
        ...(utm === undefined ? {} : { utm }),
        ...(check === undefined ? {} : { bot: check }),
      },
      {
        onSuccess: (target) => {
          if (target.type === 'message') {
            setMessage(target.text);
            return;
          }
          if (target.type === 'event_type') {
            // Our own booking page: stay in the app (the URL carries the prefill and `rs`).
            const url = new URL(target.url);
            void navigate(`${url.pathname}${url.search}`);
            return;
          }
          window.location.assign(target.url);
        },
        onError: () => {
          if (!needsTurnstile) return;
          setTurnstileToken(null);
          setTurnstileReset((count) => count + 1);
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={onSubmit} className="space-y-5 rounded-xl border bg-card p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight">{form.title}</h1>
        {form.description !== null && (
          <p className="whitespace-pre-line text-muted-foreground">{form.description}</p>
        )}
      </header>
      <FormAlert message={submit.isError ? formErrorMessage(submit.error) : undefined} />
      {form.fields.map((field) => (
        <FieldInput
          key={field.id}
          field={field}
          value={answers[field.id]}
          error={errors[field.id]}
          onChange={(value) => {
            setAnswers({ ...answers, [field.id]: value });
          }}
        />
      ))}
      {botCheck !== null && <HoneypotField ref={honeypot} />}
      {turnstileSiteKey !== null && (
        <TurnstileWidget
          siteKey={turnstileSiteKey}
          cData={`routing-${slug}`}
          resetKey={turnstileReset}
          onToken={setTurnstileToken}
        />
      )}
      <Button
        type="submit"
        className="w-full"
        disabled={submit.isPending || (needsTurnstile && turnstileToken === null)}
      >
        {submit.isPending ? 'Sending…' : 'Continue'}
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    </form>
  );
}

/** `/:username/r/:formSlug` (Phase 13 M4): answer a few questions, then go where they lead. */
export function RoutingFormRoute() {
  const { username = '', formSlug = '' } = useParams();
  const query = useQuery(publicRoutingQuery(username, formSlug));
  useDocumentTitle(query.data?.form.title);
  if (query.isPending) {
    return (
      <div role="status" aria-label="Loading form">
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }
  if (query.isError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <NotFound />;
    return (
      <LoadError
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  return (
    <div className="mx-auto max-w-xl">
      <RoutingFormPage
        username={username}
        slug={formSlug}
        form={query.data.form}
        botCheck={query.data.botCheck ?? null}
      />
    </div>
  );
}
