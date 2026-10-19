import { useQueryClient } from '@tanstack/react-query';
import * as React from 'react';
import { useNavigate } from 'react-router-dom';

import type { ManageView } from '@scheduler/shared';
import { Button, toast } from '@scheduler/ui';

import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { eventSlotsKey } from '../../booking/api/queries.ts';
import { DurationPicker } from '../../booking/components/duration-picker.tsx';
import { SlotPicker } from '../../booking/components/slot-picker.tsx';
import type { SlotChoice } from '../../booking/components/slot-picker.tsx';
import { useBookingSearchParams } from '../../booking/hooks/use-booking-search-params.ts';
import { saveConfirmation } from '../../booking/lib/confirmation-store.ts';
import type { ConfirmedBooking } from '../../booking/lib/confirmation-store.ts';
import { AttemptKey } from '../../booking/lib/idempotency.ts';
import { manageQuery, useReschedule } from '../api.ts';

interface RescheduleFlowProps {
  token: string;
  view: ManageView;
  onCancel: () => void;
}

/** Pick a new time with the booking page's calendar, then move the booking there. */
export function RescheduleFlow({ token, view, onCancel }: RescheduleFlowProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const reschedule = useReschedule(token);
  const attempt = React.useRef(new AttemptKey());
  const { search, update } = useBookingSearchParams(view.durations);
  const duration = search.duration ?? view.durationMin;

  const confirm = ({ startUtc, zone, format }: SlotChoice) => {
    const body = { startUtc, timeZone: zone, durationMin: duration };
    reschedule.mutate(
      { body, idempotencyKey: attempt.current.for(body) },
      {
        onSuccess: (confirmation) => {
          attempt.current.settle();
          const state: ConfirmedBooking = {
            confirmation,
            hostName: view.hostName,
            hostZone: null,
            rescheduled: true,
            hour12: format === '12',
          };
          saveConfirmation(state);
          // The old manage link is spent: replace it in history with the new booking.
          void navigate(`/booking/${encodeURIComponent(confirmation.uid)}/confirmed`, {
            replace: true,
            state,
          });
        },
        onError: (error) => {
          const answered = error instanceof ApiError && error.status > 0 && error.status < 500;
          if (answered) attempt.current.settle();
          if (
            error instanceof ApiError &&
            (error.code === 'SLOT_TAKEN' || error.code === 'SEATS_FULL')
          ) {
            toast.error('That time was just taken. Please pick another.');
            update({ slot: undefined });
            void queryClient.invalidateQueries({
              queryKey: eventSlotsKey(view.username, view.eventSlug),
            });
          } else {
            toast.error(formErrorMessage(error));
            if (error instanceof ApiError && error.code === 'POLICY_VIOLATION') {
              void queryClient.invalidateQueries({ queryKey: manageQuery(token).queryKey });
              onCancel();
            }
          }
        },
      },
    );
  };

  return (
    <section aria-labelledby="reschedule-heading" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="reschedule-heading" className="text-lg font-semibold">
          Pick a new time
        </h2>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Keep the current time
        </Button>
      </div>
      <DurationPicker
        durations={view.durations}
        value={duration}
        onChange={(next) => {
          update({ duration: String(next), slot: undefined });
        }}
      />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,13rem)]">
        <SlotPicker
          manageToken={token}
          username={view.username}
          slug={view.eventSlug}
          duration={duration}
          defaultZone={view.timeZone}
          search={search}
          update={update}
          pending={reschedule.isPending}
          onConfirm={confirm}
        />
      </div>
    </section>
  );
}
