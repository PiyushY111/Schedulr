import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, LinkIcon, Star } from 'lucide-react';
import * as React from 'react';
import { useParams } from 'react-router-dom';

import { FEEDBACK_COMMENT_MAX } from '@scheduler/shared';
import { Button, Card, CardContent, cn, Label, Skeleton, Textarea } from '@scheduler/ui';

import { FormAlert } from '../../components/form-field.tsx';
import { feedbackQuery, useSubmitFeedback } from '../../features/feedback/api.ts';
import { ApiError } from '../../lib/api-client.ts';
import { formErrorMessage } from '../../lib/form-errors.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

import { LoadError } from './load-error.tsx';

const RATINGS = [1, 2, 3, 4, 5] as const;
const iconClass = 'mx-auto h-8 w-8 text-muted-foreground';

function Panel({
  icon,
  title,
  children,
}: {
  icon?: React.ReactNode;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <Card className="mx-auto max-w-xl shadow-lg">
      <CardContent className="space-y-4 p-6">
        {icon}
        <h1 className="text-center text-xl font-semibold">{title}</h1>
        {children}
      </CardContent>
    </Card>
  );
}

const thanks = (title: string) => (
  <Panel icon={<CheckCircle2 className={iconClass} aria-hidden="true" />} title={title}>
    <p className="text-center text-muted-foreground">You can close this page.</p>
  </Panel>
);

function RatingField({
  value,
  onChange,
  error,
}: {
  value: number | null;
  onChange: (rating: number) => void;
  error?: string | undefined;
}) {
  return (
    <div className="space-y-2">
      <p id="rating-label" className="text-center text-sm font-medium">
        Your rating
      </p>
      <div
        role="radiogroup"
        aria-labelledby="rating-label"
        aria-describedby={error ? 'rating-error' : undefined}
        className="flex justify-center gap-1"
      >
        {RATINGS.map((rating) => {
          const on = value !== null && rating <= value;
          return (
            <label
              key={rating}
              className="cursor-pointer rounded-md p-1 focus-within:ring-2 focus-within:ring-ring"
            >
              <input
                type="radio"
                name="rating"
                value={rating}
                checked={value === rating}
                aria-label={`${String(rating)} out of 5`}
                className="sr-only"
                onChange={() => {
                  onChange(rating);
                }}
              />
              <Star
                aria-hidden
                className={cn(
                  'size-8',
                  on ? 'fill-amber-400 text-amber-500' : 'text-muted-foreground',
                )}
              />
            </label>
          );
        })}
      </div>
      {error && (
        <p id="rating-error" className="text-center text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** `/f/:token`: the built-in feedback page behind the follow-up email (Phase 10 M3, D3). */
export function FeedbackRoute() {
  const { token = '' } = useParams<{ token: string }>();
  const view = useQuery(feedbackQuery(token));
  const submit = useSubmitFeedback(token);
  const [rating, setRating] = React.useState<number | null>(null);
  const [comment, setComment] = React.useState('');
  const [ratingError, setRatingError] = React.useState<string>();
  useDocumentTitle('Feedback');

  const meta = <meta name="referrer" content="no-referrer" />;
  const status = view.error instanceof ApiError ? view.error.status : null;
  const already =
    view.data?.status === 'submitted' ||
    (submit.error instanceof ApiError && submit.error.status === 409);

  let content: React.ReactNode;
  if (status === 404) {
    content = (
      <Panel
        icon={<LinkIcon className={iconClass} aria-hidden="true" />}
        title="This link is not valid"
      >
        <p className="text-center text-muted-foreground">
          It may be mistyped. Use the link in your follow-up email.
        </p>
      </Panel>
    );
  } else if (status === 410) {
    content = (
      <Panel
        icon={<LinkIcon className={iconClass} aria-hidden="true" />}
        title="This feedback link has expired"
      >
        <p className="text-center text-muted-foreground">Feedback links work for 30 days.</p>
      </Panel>
    );
  } else if (view.isError) {
    content = <LoadError onRetry={() => void view.refetch()} />;
  } else if (view.data === undefined) {
    content = <Skeleton className="mx-auto h-72 max-w-xl" aria-label="Loading" />;
  } else if (already) {
    content = thanks('Thanks, already received');
  } else if (submit.isSuccess) {
    content = thanks('Thanks for your feedback');
  } else {
    const onSubmit = (event: React.FormEvent) => {
      event.preventDefault();
      if (rating === null) {
        setRatingError('Choose a rating from 1 to 5');
        return;
      }
      const note = comment.trim();
      submit.mutate({ rating, ...(note === '' ? {} : { comment: note }) });
    };
    content = (
      <Panel title={`How was ${view.data.title} with ${view.data.hostName}?`}>
        <form onSubmit={onSubmit} className="space-y-5" noValidate>
          <RatingField
            value={rating}
            error={ratingError}
            onChange={(next) => {
              setRating(next);
              setRatingError(undefined);
            }}
          />
          <div className="space-y-1.5">
            <Label htmlFor="feedback-comment">Anything to add? (optional)</Label>
            <Textarea
              id="feedback-comment"
              rows={4}
              maxLength={FEEDBACK_COMMENT_MAX}
              value={comment}
              onChange={(event) => {
                setComment(event.target.value);
              }}
            />
          </div>
          <FormAlert
            message={submit.error && !already ? formErrorMessage(submit.error) : undefined}
          />
          <Button type="submit" className="w-full" disabled={submit.isPending}>
            Send feedback
          </Button>
        </form>
      </Panel>
    );
  }

  return (
    <>
      {meta}
      <meta name="robots" content="noindex" />
      {content}
    </>
  );
}
