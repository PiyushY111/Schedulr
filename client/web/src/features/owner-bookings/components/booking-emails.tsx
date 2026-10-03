import type { BookingEmailView } from '@scheduler/shared';
import { Badge } from '@scheduler/ui';

import { formatSlotTime } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { describeWhen } from '../../booking/lib/when.ts';

const TEMPLATE_LABELS: Record<string, string> = {
  'booking.confirmed.invitee': 'Confirmation',
  'booking.confirmed.owner': 'New-booking notice',
  'booking.rescheduled': 'Reschedule notice',
  'booking.cancelled': 'Cancellation notice',
  'booking.reminder': 'Reminder',
};

const STATUS_LABELS: Record<BookingEmailView['status'], string> = {
  QUEUED: 'Queued',
  SENDING: 'Sending',
  DEFERRED: 'Retrying',
  SENT: 'Sent',
  BOUNCED: 'Bounced',
  COMPLAINED: 'Spam report',
  FAILED: 'Failed',
  SUPPRESSED: 'Not sent',
  CANCELLED: 'Cancelled',
};

const PROBLEMS = new Set<BookingEmailView['status']>([
  'BOUNCED',
  'COMPLAINED',
  'FAILED',
  'SUPPRESSED',
]);

interface BookingEmailsProps {
  emails: BookingEmailView[];
  zone: IanaZone;
  hour12: boolean;
  locale: string;
}

/** Read-only list of the booking's emails (Phase 7 M6; the full log is Phase 10). */
export function BookingEmails({ emails, zone, hour12, locale }: BookingEmailsProps) {
  if (emails.length === 0) return null;
  return (
    <section aria-labelledby="booking-emails" className="space-y-2">
      <h3 id="booking-emails" className="text-sm font-semibold">
        Emails
      </h3>
      <ul className="space-y-2 text-sm">
        {emails.map((email) => {
          const { day } = describeWhen(email.createdAt, email.createdAt, zone, hour12, locale);
          const time = formatSlotTime(email.createdAt, zone, hour12, locale);
          const problem = PROBLEMS.has(email.status);
          return (
            <li key={email.id} className="rounded-md border p-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{TEMPLATE_LABELS[email.template] ?? 'Email'}</span>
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
