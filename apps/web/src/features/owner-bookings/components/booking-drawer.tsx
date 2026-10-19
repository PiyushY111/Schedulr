import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import * as React from 'react';

import type { BookingDetail } from '@scheduler/shared';
import {
  Alert,
  Badge,
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  toast,
} from '@scheduler/ui';

import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { safeHttpUrl } from '../../booking/lib/calendar-links.ts';
import { describeWhen } from '../../booking/lib/when.ts';
import { BookedViaLink } from '../../links/components/booked-via-link.tsx';
import { CancelDialog } from '../../manage/components/cancel-dialog.tsx';
import { bookingQuery, useCancelOwnerBooking } from '../api/queries.ts';
import { EMAIL_ISSUE_EXPLANATIONS } from '../email-issue.ts';
import { answerText, isActive, laterDatesOf, STATUS_LABELS } from '../lib.ts';

import { AttentionBadge, AttentionBanner } from './attention.tsx';
import { Attendance, BookingActionsMenu } from './booking-actions.tsx';
import { BookingEmails } from './booking-emails.tsx';
import { BookingHistory } from './booking-history.tsx';
import { EmailIssueBadge } from './email-issue-badge.tsx';
import { GroupAttendees } from './group-attendees.tsx';
import { PrivateNotes } from './private-notes.tsx';
import { HostRow } from './reassign-host.tsx';
import { RequestDecision } from './request-decision.tsx';
import { SeriesDates } from './series-dates.tsx';

interface DrawerProps {
  uid: string | undefined;
  zone: IanaZone;
  hour12: boolean;
  locale: string;
  onClose: () => void;
  /** After the close animation: where focus should go (the sheet was opened from the URL). */
  onClosed?: () => void;
}

function Details({
  booking,
  zone,
  hour12,
  locale,
}: { booking: BookingDetail } & Pick<DrawerProps, 'zone' | 'hour12' | 'locale'>) {
  const [cancelOpen, setCancelOpen] = React.useState(false);
  /** Phase 13 M5: cancel this date only, or this one and every later date of its series. */
  const [cancelScope, setCancelScope] = React.useState<'one' | 'future'>('one');
  const cancel = useCancelOwnerBooking(booking.uid);
  const later = laterDatesOf(booking);
  const when = describeWhen(booking.startUtc, booking.endUtc, zone, hour12, locale);
  const join = safeHttpUrl(booking.meetingUrl ?? booking.location.href);
  const guests = booking.attendees.filter((attendee) => attendee.isGuest);
  // Phase 12: a group session is about the event; its people are listed apart.
  const group = booking.seats !== null;

  return (
    <div className="space-y-6">
      <SheetHeader>
        <SheetTitle>{group ? booking.title : booking.invitee.name}</SheetTitle>
        <SheetDescription>
          {booking.title} · {when.day}, {when.time}
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={isActive(booking.status) ? 'secondary' : 'outline'}>
          {STATUS_LABELS[booking.status]}
        </Badge>
        <AttentionBadge attention={booking.needsAttention} />
        <EmailIssueBadge issue={booking.emailIssue} />
        <div className="ml-auto">
          <BookingActionsMenu booking={booking} />
        </div>
      </div>
      {booking.status === 'PENDING' && !group && (
        <RequestDecision
          uid={booking.uid}
          name={booking.invitee.name}
          expiresAt={booking.approvalExpiresAt}
        />
      )}
      <AttentionBanner
        booking={booking}
        zone={zone}
        hour12={hour12}
        locale={locale}
        onCancel={() => {
          setCancelOpen(true);
        }}
      />
      {booking.emailIssue !== null && (
        <p className="text-sm text-muted-foreground">
          {EMAIL_ISSUE_EXPLANATIONS[booking.emailIssue.kind]}
        </p>
      )}
      {booking.cancelReason && (
        <p className="whitespace-pre-line text-sm">Cancellation reason: {booking.cancelReason}</p>
      )}
      <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-2.5 rounded-lg border bg-background p-4 text-sm">
        {!group && (
          <>
            <dt className="text-muted-foreground">Email</dt>
            <dd className="break-all">{booking.invitee.email}</dd>
            <dt className="text-muted-foreground">Their zone</dt>
            <dd>{booking.invitee.timeZone}</dd>
          </>
        )}
        {guests.length > 0 && (
          <>
            <dt className="text-muted-foreground">Guests</dt>
            <dd>
              <ul>
                {guests.map((guest) => (
                  <li key={guest.email} className="break-all">
                    {guest.email}
                  </li>
                ))}
              </ul>
            </dd>
          </>
        )}
        <HostRow booking={booking} />
        <dt className="text-muted-foreground">Location</dt>
        <dd>
          {booking.location.label}
          {booking.location.text && booking.location.text !== booking.location.label && (
            <span className="block break-all text-muted-foreground">{booking.location.text}</span>
          )}
          {join && (
            <a
              href={join}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline"
            >
              Join meeting
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
        </dd>
        {(group ? [] : booking.answers).map((answer) => (
          <React.Fragment key={answer.label}>
            <dt className="text-muted-foreground">{answer.label}</dt>
            <dd className="whitespace-pre-line break-words">{answerText(answer.value)}</dd>
          </React.Fragment>
        ))}
      </dl>
      {booking.chain.length > 1 && (
        <section aria-labelledby="booking-chain" className="space-y-2">
          <h3 id="booking-chain" className="text-base font-bold tracking-tight">
            Reschedules
          </h3>
          <ol className="space-y-1 text-sm">
            {booking.chain.map((link) => {
              const at = describeWhen(link.startUtc, link.endUtc, zone, hour12, locale);
              return (
                <li key={link.uid} aria-current={link.uid === booking.uid ? 'true' : undefined}>
                  {at.day}, {at.time}{' '}
                  <span className="text-muted-foreground">({STATUS_LABELS[link.status]})</span>
                </li>
              );
            })}
          </ol>
        </section>
      )}
      {booking.series !== null && (
        <SeriesDates booking={booking} zone={zone} hour12={hour12} locale={locale} />
      )}
      <GroupAttendees booking={booking} />
      {booking.singleUseLinkId !== null && <BookedViaLink linkId={booking.singleUseLinkId} />}
      <Attendance booking={booking} />
      <PrivateNotes uid={booking.uid} initial={booking.ownerNotes} />
      <BookingEmails emails={booking.emails} zone={zone} hour12={hour12} locale={locale} />
      <BookingHistory history={booking.history} zone={zone} hour12={hour12} locale={locale} />
      {isActive(booking.status) && (
        <Button
          type="button"
          variant="outline"
          className="w-full text-destructive"
          onClick={() => {
            setCancelScope('one');
            setCancelOpen(true);
          }}
        >
          {group ? 'Cancel the whole session' : later > 0 ? 'Cancel this date' : 'Cancel booking'}
        </Button>
      )}
      {isActive(booking.status) && later > 0 && (
        <Button
          type="button"
          variant="outline"
          className="w-full text-destructive"
          onClick={() => {
            setCancelScope('future');
            setCancelOpen(true);
          }}
        >
          Cancel this and {later} later {later === 1 ? 'date' : 'dates'}
        </Button>
      )}
      <CancelDialog
        open={cancelOpen}
        title={
          group
            ? `Cancel ${booking.title} for everyone?`
            : cancelScope === 'future'
              ? `Cancel this and ${String(later)} later ${later === 1 ? 'date' : 'dates'} with ${booking.invitee.name}?`
              : `Cancel the booking with ${booking.invitee.name}?`
        }
        description={
          group
            ? 'Everyone with a seat gets an email with your reason, and the time opens up again.'
            : 'They get an email with your reason, and the time opens up again.'
        }
        pending={cancel.isPending}
        error={cancel.error ? formErrorMessage(cancel.error) : undefined}
        onOpenChange={(open) => {
          setCancelOpen(open);
          if (!open) cancel.reset();
        }}
        onConfirm={(reason) => {
          cancel.mutate(
            { reason, scope: cancelScope },
            {
              onSuccess: () => {
                setCancelOpen(false);
                toast.success('Booking cancelled. The invitee has been told.');
              },
            },
          );
        }}
      />
    </div>
  );
}

/** `?booking=uid`: one booking in a side sheet (focus trapped; Escape closes; focus returns). */
export function BookingDrawer({ uid, zone, hour12, locale, onClose, onClosed }: DrawerProps) {
  const detail = useQuery({ ...bookingQuery(uid ?? ''), enabled: uid !== undefined });
  const notFound = detail.error instanceof ApiError && detail.error.status === 404;
  return (
    <Sheet
      open={uid !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        className="w-full overflow-y-auto sm:max-w-lg"
        onCloseAutoFocus={(event) => {
          if (!onClosed) return;
          event.preventDefault();
          onClosed();
        }}
      >
        {detail.isPending && (
          <>
            <SheetTitle className="sr-only">Loading booking</SheetTitle>
            <Skeleton className="h-64 w-full rounded-xl" />
          </>
        )}
        {detail.isError && (
          <>
            <SheetTitle>
              {notFound ? 'Booking not found' : 'Booking could not be loaded'}
            </SheetTitle>
            {!notFound && (
              <Alert role="alert" className="mt-4 flex items-center justify-between gap-4">
                <span>{formErrorMessage(detail.error)}</span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void detail.refetch();
                  }}
                >
                  Try again
                </Button>
              </Alert>
            )}
          </>
        )}
        {detail.data && (
          <Details booking={detail.data} zone={zone} hour12={hour12} locale={locale} />
        )}
      </SheetContent>
    </Sheet>
  );
}
