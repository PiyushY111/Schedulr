import * as React from 'react';

import type { BookingListItem } from '@scheduler/shared';
import { Badge, Button, toast } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { formatSlotTime } from '../../../lib/time.ts';
import type { IanaZone } from '../../../lib/time.ts';
import { longDate } from '../../availability/lib/calendar.ts';
import { CancelDialog } from '../../manage/components/cancel-dialog.tsx';
import { useApproveRequest, useBulkDecision, useDeclineRequest } from '../api/queries.ts';
import { groupByDay } from '../lib.ts';

import { expiresIn } from './expires-in.ts';

interface PendingListProps {
  bookings: readonly BookingListItem[];
  zone: IanaZone;
  hour12: boolean;
  locale: string;
  onOpen: (uid: string) => void;
}

/** One request: approve or decline here; a group session's attendees are decided in its drawer. */
function PendingRow({
  booking,
  zone,
  hour12,
  selected,
  onSelect,
  onOpen,
}: {
  booking: BookingListItem;
  zone: IanaZone;
  hour12: boolean;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  onOpen: (uid: string) => void;
}) {
  const [declining, setDeclining] = React.useState(false);
  const approve = useApproveRequest(booking.uid);
  const decline = useDeclineRequest(booking.uid);
  const group = booking.seats !== null;
  const who = group ? booking.title : booking.invitee.name;
  const time = `${formatSlotTime(booking.startUtc, zone, hour12)} – ${formatSlotTime(booking.endUtc, zone, hour12)}`;

  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3.5">
      {!group && (
        <input
          type="checkbox"
          className="h-4 w-4"
          aria-label={`Select the request from ${who}`}
          checked={selected}
          onChange={(event) => {
            onSelect(event.target.checked);
          }}
        />
      )}
      <button
        type="button"
        className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => {
          onOpen(booking.uid);
        }}
      >
        <span className="block truncate font-semibold">{who}</span>
        <span className="block truncate text-sm text-muted-foreground">
          {time} · {group ? `${String(booking.pendingCount)} waiting` : booking.title}
        </span>
      </button>
      {booking.approvalExpiresAt !== null && (
        <Badge variant="outline">{expiresIn(booking.approvalExpiresAt)}</Badge>
      )}
      {group ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            onOpen(booking.uid);
          }}
        >
          Review attendees
        </Button>
      ) : (
        <span className="flex gap-2">
          <Button
            type="button"
            size="sm"
            disabled={approve.isPending}
            aria-label={`Approve ${who}`}
            onClick={() => {
              approve.mutate(
                {},
                {
                  onSuccess: () => toast.success(`Approved. ${who} has been told.`),
                  onError: (error) => toast.error(formErrorMessage(error)),
                },
              );
            }}
          >
            Approve
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={`Decline ${who}`}
            onClick={() => {
              setDeclining(true);
            }}
          >
            Decline
          </Button>
        </span>
      )}
      <CancelDialog
        open={declining}
        title={`Decline the request from ${who}?`}
        description="They get an email with your note, and the time opens up again."
        confirmLabel="Decline"
        busyLabel="Declining…"
        keepLabel="Keep it waiting"
        pending={decline.isPending}
        error={decline.error ? formErrorMessage(decline.error) : undefined}
        onOpenChange={(open) => {
          setDeclining(open);
          if (!open) decline.reset();
        }}
        onConfirm={(reason) => {
          decline.mutate(
            { ...(reason === undefined ? {} : { reason }) },
            {
              onSuccess: () => {
                setDeclining(false);
                toast.success('Declined. They have been told.');
              },
            },
          );
        }}
      />
    </li>
  );
}

/**
 * Phase 12 M2: the Pending tab — requests waiting for the owner, soonest first, with how long each
 * still waits. One-on-one requests can be approved or declined together (each on its own).
 */
export function PendingList({ bookings, zone, hour12, locale, onOpen }: PendingListProps) {
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set());
  const bulk = useBulkDecision();
  const selectable = bookings.filter((booking) => booking.seats === null).map((b) => b.uid);
  const chosen = selectable.filter((uid) => selected.has(uid));

  const decideAll = (action: 'approve' | 'decline') => {
    bulk.mutate(
      { action, items: chosen.map((uid) => ({ uid })) },
      {
        onSuccess: (results) => {
          const done = results.filter((result) => result.ok).length;
          const failed = results.length - done;
          const verb = action === 'approve' ? 'Approved' : 'Declined';
          if (failed === 0) toast.success(`${verb} ${String(done)}.`);
          else toast.error(`${verb} ${String(done)}; ${String(failed)} had already been decided.`);
          setSelected(new Set());
        },
        onError: (error) => toast.error(formErrorMessage(error)),
      },
    );
  };

  return (
    <div className="space-y-4">
      {selectable.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-4 py-2.5">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={chosen.length === selectable.length}
              onChange={(event) => {
                setSelected(new Set(event.target.checked ? selectable : []));
              }}
            />
            Select all
          </label>
          <span className="ml-auto flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={chosen.length === 0 || bulk.isPending}
              onClick={() => {
                decideAll('approve');
              }}
            >
              Approve selected ({chosen.length})
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={chosen.length === 0 || bulk.isPending}
              onClick={() => {
                decideAll('decline');
              }}
            >
              Decline selected
            </Button>
          </span>
        </div>
      )}
      {groupByDay(bookings, zone).map((day) => {
        const headingId = `pending-day-${day.date}`;
        return (
          <section
            key={day.date}
            aria-labelledby={headingId}
            className="overflow-hidden rounded-xl border bg-card"
          >
            <h2 id={headingId} className="border-b bg-muted/50 px-4 py-2.5 text-sm font-bold">
              {longDate(day.date, locale)}
            </h2>
            <ul className="divide-y">
              {day.bookings.map((booking) => (
                <PendingRow
                  key={booking.uid}
                  booking={booking}
                  zone={zone}
                  hour12={hour12}
                  selected={selected.has(booking.uid)}
                  onSelect={(on) => {
                    setSelected((current) => {
                      const next = new Set(current);
                      if (on) next.add(booking.uid);
                      else next.delete(booking.uid);
                      return next;
                    });
                  }}
                  onOpen={onOpen}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
