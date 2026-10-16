import { Link } from 'react-router-dom';

import type { EmailMessageDetail } from '@scheduler/shared';
import { Badge, Button, Tabs, TabsContent, TabsList, TabsTrigger, toast } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useResend } from '../api.ts';
import { formatStamp } from '../lib/format.ts';
import type { Display } from '../lib/format.ts';
import { CATEGORY_LABELS, STATUS_LABELS, statusVariant, templateLabel } from '../lib/labels.ts';

import { HeadersView } from './headers-view.tsx';
import { Timeline } from './timeline.tsx';

function Summary({ message }: { message: EmailMessageDetail }) {
  const rows: [string, string | null][] = [
    ['To', message.toName ? `${message.toName} <${message.to}>` : message.to],
    ['From', message.fromName ? `${message.fromName} <${message.fromEmail}>` : message.fromEmail],
    ['Reply-To', message.replyTo],
    ['Template', templateLabel(message.templateKey)],
    ['Kind', CATEGORY_LABELS[message.category]],
    ['Attempts', String(message.attempts)],
    ['Mail server', message.mxHost],
    ['Last reply', message.lastResponse],
    ['Message-ID', message.messageIdHdr],
  ];
  return (
    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
      {rows
        .filter((row): row is [string, string] => row[1] !== null)
        .map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-all">{value}</dd>
          </div>
        ))}
    </dl>
  );
}

function Content({ message, display }: { message: EmailMessageDetail; display: Display }) {
  if (message.html === null) {
    return (
      <p className="text-sm text-muted-foreground">
        {message.bodyPurgedAt === null
          ? 'No content was stored for this email.'
          : `This email’s content is no longer kept (removed ${formatStamp(message.bodyPurgedAt, display)}). Its timeline and headers stay.`}
      </p>
    );
  }
  return (
    <iframe
      title="Email content"
      sandbox=""
      srcDoc={message.html}
      className="h-[32rem] w-full rounded-md border bg-white"
    />
  );
}

function Links({ message, display }: { message: EmailMessageDetail; display: Display }) {
  if (message.resentFromId === null && message.resends.length === 0) return null;
  return (
    <ul className="space-y-1 text-sm">
      {message.resentFromId !== null && (
        <li>
          This is a resend.{' '}
          <Link
            className="underline underline-offset-4"
            to={`/app/email/messages/${message.resentFromId}`}
          >
            Original email
          </Link>
        </li>
      )}
      {message.resends.map((resend) => (
        <li key={resend.id}>
          <Link className="underline underline-offset-4" to={`/app/email/messages/${resend.id}`}>
            {`Resent ${formatStamp(resend.createdAt, display)}`}
          </Link>{' '}
          · {STATUS_LABELS[resend.status]}
        </li>
      ))}
    </ul>
  );
}

/** One email: what was sent, to whom, what happened to it, and the owner's actions. */
export function MessageView({
  message,
  display,
}: {
  message: EmailMessageDetail;
  display: Display;
}) {
  const resend = useResend(message.id);
  const purged = message.html === null;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="break-words text-[1.75rem] font-bold leading-tight tracking-tight sm:text-[2.125rem]">
            {message.subject}
          </h1>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <Badge variant={statusVariant(message.status)}>{STATUS_LABELS[message.status]}</Badge>
            <time dateTime={message.createdAt}>{formatStamp(message.createdAt, display)}</time>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {message.bookingUid !== null && (
            <Button asChild variant="outline">
              <Link to={`/app/bookings?booking=${encodeURIComponent(message.bookingUid)}`}>
                View booking
              </Link>
            </Button>
          )}
          <Button
            disabled={purged || resend.isPending}
            title={purged ? 'The content is no longer kept' : undefined}
            onClick={() => {
              resend.mutate(undefined, {
                onSuccess: () =>
                  toast.success('Resend queued. The new email appears in the log in a moment.'),
                onError: (error) => toast.error(formErrorMessage(error)),
              });
            }}
          >
            Resend
          </Button>
        </div>
      </div>
      <Summary message={message} />
      <Links message={message} display={display} />
      <Tabs defaultValue="timeline">
        <TabsList>
          <TabsTrigger value="timeline">Timeline</TabsTrigger>
          <TabsTrigger value="content">Content</TabsTrigger>
          <TabsTrigger value="headers" disabled={!message.hasHeaders}>
            Headers
          </TabsTrigger>
        </TabsList>
        <TabsContent value="timeline" className="pt-4">
          <Timeline events={message.events} display={display} />
        </TabsContent>
        <TabsContent value="content" className="pt-4">
          <Content message={message} display={display} />
        </TabsContent>
        <TabsContent value="headers" className="pt-4">
          <HeadersView id={message.id} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
