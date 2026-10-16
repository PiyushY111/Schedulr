import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';

import type { BookingEmailView } from '@scheduler/shared';
import { Badge } from '@scheduler/ui';

import { formatSlotTime } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { meQueryOptions } from '../../auth/api.ts';
import { describeWhen } from '../../booking/lib/when.ts';
import { PROBLEM_STATUSES, STATUS_LABELS, templateLabel } from '../../email-log/lib/labels.ts';

interface BookingEmailsProps {
  emails: BookingEmailView[];
  zone: IanaZone;
  hour12: boolean;
  locale: string;
}

/**
 * The booking's emails. For the operator each opens its timeline in the message log (Phase 10 M6);
 * other accounts see the status only, because the log is admin-only (multi-user).
 */
export function BookingEmails({ emails, zone, hour12, locale }: BookingEmailsProps) {
  const { data: me } = useQuery(meQueryOptions);
  if (emails.length === 0) return null;
  const canOpenLog = me?.isAdmin === true;
  return (
    <section aria-labelledby="booking-emails" className="space-y-2">
      <h3 id="booking-emails" className="text-base font-bold tracking-tight">
        Emails
      </h3>
      <ul className="space-y-2 text-sm">
        {emails.map((email) => {
          const { day } = describeWhen(email.createdAt, email.createdAt, zone, hour12, locale);
          const time = formatSlotTime(email.createdAt, zone, hour12, locale);
          const problem = PROBLEM_STATUSES.has(email.status);
          return (
            <li key={email.id} className="rounded-lg border bg-background p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {canOpenLog ? (
                  <Link
                    to={`/app/email/messages/${email.id}`}
                    className="font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {templateLabel(email.template)}
                  </Link>
                ) : (
                  <span className="font-medium">{templateLabel(email.template)}</span>
                )}
                <Badge
                  variant={
                    problem ? 'destructive' : email.status === 'SENT' ? 'success' : 'outline'
                  }
                >
                  {STATUS_LABELS[email.status]}
                </Badge>
              </div>
              <p className="break-all text-muted-foreground">
                To {email.to} · {day}, {time}
              </p>
              {problem && email.lastEvent?.summary && (
                <p className="mt-1 break-words text-destructive">{email.lastEvent.summary}</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
