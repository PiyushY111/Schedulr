import { MapPin, Users } from 'lucide-react';

import type { BookingListItem } from '@scheduler/shared';
import { Badge, cn } from '@scheduler/ui';

import { formatSlotTime } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { isActive, STATUS_LABELS } from '../lib.ts';

import { AttentionBadge } from './attention.tsx';
import { EmailIssueBadge } from './email-issue-badge.tsx';

interface BookingRowProps {
  booking: BookingListItem;
  zone: IanaZone;
  hour12: boolean;
  onOpen: (uid: string) => void;
}

export function BookingRow({ booking, zone, hour12, onOpen }: BookingRowProps) {
  const time = `${formatSlotTime(booking.startUtc, zone, hour12)} – ${formatSlotTime(booking.endUtc, zone, hour12)}`;
  const active = isActive(booking.status);
  return (
    <li>
      <button
        type="button"
        className="grid w-full gap-1 px-4 py-3.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none sm:grid-cols-[9rem_minmax(0,1fr)_auto] sm:items-center sm:gap-4"
        onClick={() => {
          onOpen(booking.uid);
        }}
      >
        <span
          className={cn(
            'text-sm font-semibold tabular-nums',
            !active && 'text-muted-foreground line-through',
          )}
        >
          {time}
        </span>
        <span className="min-w-0">
          <span className="block truncate font-semibold">
            {booking.seats === null ? booking.invitee.name : booking.title}
          </span>
          <span className="block truncate text-sm text-muted-foreground">
            {booking.seats === null ? (
              <>
                {booking.title}
                <span className="hidden md:inline"> · {booking.invitee.email}</span>
              </>
            ) : (
              `Group session · ${String(booking.seats.taken)} of ${String(booking.seats.limit)} seats taken`
            )}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
            {booking.location.label}
          </span>
          {booking.guestCount > 0 && (
            <span className="inline-flex items-center gap-1">
              <Users className="h-3.5 w-3.5" aria-hidden="true" />+{booking.guestCount}
            </span>
          )}
          <AttentionBadge attention={booking.needsAttention} />
          <EmailIssueBadge issue={booking.emailIssue} />
          {booking.status !== 'CONFIRMED' && (
            <Badge variant={active ? 'secondary' : 'outline'}>
              {STATUS_LABELS[booking.status]}
            </Badge>
          )}
        </span>
      </button>
    </li>
  );
}
