import { CalendarX2 } from 'lucide-react';

import type { BookingAttention, BookingDetail } from '@scheduler/shared';
import { Badge, Button } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { describeWhen } from '../../booking/lib/when.ts';
import { useResolveAttention } from '../api/queries.ts';

/** Phase 9 M3: the row/drawer badge. Text, not colour alone, says what happened. */
export function AttentionBadge({ attention }: { attention: BookingAttention | null }) {
  if (attention === null) return null;
  return (
    <Badge
      variant="destructive"
      className="gap-1"
      title={
        attention.reason === 'moved'
          ? 'The Google Calendar event was moved outside Scheduler'
          : 'The Google Calendar event was deleted outside Scheduler'
      }
    >
      <CalendarX2 className="h-3.5 w-3.5" aria-hidden="true" />
      Changed in Google
    </Badge>
  );
}

interface AttentionBannerProps {
  booking: BookingDetail;
  zone: IanaZone;
  hour12: boolean;
  locale: string;
  /** Opens the normal cancel dialog (reason, invitee email). */
  onCancel: () => void;
}

/**
 * Phase 9 M3: the booking's Google event was moved or deleted outside the app. Nothing changed
 * for the invitee; the owner keeps the booking (the event is written back), cancels it, or
 * dismisses the notice.
 */
export function AttentionBanner({ booking, zone, hour12, locale, onCancel }: AttentionBannerProps) {
  const resolve = useResolveAttention(booking.uid);
  const attention = booking.needsAttention;
  if (attention === null) return null;
  const google =
    attention.googleStartUtc !== null && attention.googleEndUtc !== null
      ? describeWhen(attention.googleStartUtc, attention.googleEndUtc, zone, hour12, locale)
      : null;

  return (
    <section
      aria-labelledby="booking-attention"
      className="space-y-3 rounded-md border border-destructive/50 bg-destructive/5 p-4 text-sm"
    >
      <h3 id="booking-attention" className="font-semibold">
        Changed in Google Calendar
      </h3>
      <p>
        {attention.reason === 'moved'
          ? 'This booking’s event was moved in your Google Calendar.'
          : 'This booking’s event was deleted from your Google Calendar.'}
        {google !== null && ` Google Calendar now shows ${google.day}, ${google.time}.`}
      </p>
      <p className="text-muted-foreground">
        {booking.invitee.name} still has the original time. Keep the booking to put the event back,
        or cancel it to let them know.
      </p>
      {resolve.isError && (
        <p role="alert" className="text-destructive">
          {formErrorMessage(resolve.error)}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={resolve.isPending}
          onClick={() => {
            resolve.mutate('keep');
          }}
        >
          Keep booking
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="text-destructive"
          disabled={resolve.isPending}
          onClick={onCancel}
        >
          Cancel booking
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={resolve.isPending}
          onClick={() => {
            resolve.mutate('dismiss');
          }}
        >
          Dismiss
        </Button>
      </div>
    </section>
  );
}
