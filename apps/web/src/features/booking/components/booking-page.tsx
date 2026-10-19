import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';

import type { PublicEventPage } from '@scheduler/shared';
import { Card, CardContent, toast } from '@scheduler/ui';

import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useBookingPaths, useEmbed } from '../../embed/embed-context.ts';
import { SLOT_GONE_CODES, useCreateHold } from '../api/holds.ts';
import { eventSlotsKey } from '../api/queries.ts';
import { useBookingSearchParams } from '../hooks/use-booking-search-params.ts';
import { rememberHold } from '../lib/hold-store.ts';
import { firstDateAfter } from '../lib/vacation.ts';

import { AttendeeList } from './attendee-list.tsx';
import { BookingSteps } from './booking-steps.tsx';
import { DurationPicker } from './duration-picker.tsx';
import { EventSummary } from './event-summary.tsx';
import { SlotPicker } from './slot-picker.tsx';
import type { SlotChoice } from './slot-picker.tsx';
import { VacationBanner } from './vacation-banner.tsx';

/** Phase 11 M2: the page is opened through a single-use link. */
export interface LinkMode {
  token: string;
  label: string | null;
  /** The link's first day: the calendar opens there. */
  dateFrom: string | null;
}

interface BookingPageProps {
  page: PublicEventPage;
  link?: LinkMode | undefined;
}

/**
 * `/:username/:eventSlug`: pick a date and a time, hold it, then go to the form. In link mode
 * (`/l/:token`) there is no soft hold: a single-use link has one visitor.
 */
export function BookingPage({ page, link }: BookingPageProps) {
  const { host, event, vacation } = page;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const paths = useBookingPaths();
  const embed = useEmbed();
  const hold = useCreateHold();
  const { search, params, update } = useBookingSearchParams(event.durations);
  const fixedZone = event.timeZone.mode === 'FIXED' ? event.timeZone.zone : undefined;
  const duration = search.duration ?? event.defaultDuration;

  const formSearch = ({ startUtc, zone, format }: SlotChoice) => {
    const next = new URLSearchParams(params);
    next.set('slot', startUtc);
    next.set('tz', zone);
    next.set('duration', String(duration));
    next.set('fmt', format);
    next.delete('month');
    next.delete('date');
    return next.toString();
  };

  const confirm = (choice: SlotChoice) => {
    if (link !== undefined) {
      void navigate(`/l/${encodeURIComponent(link.token)}/book?${formSearch(choice)}`);
      return;
    }
    // Phase 12: a group time has many seats; nobody holds it (the booking takes the seat).
    if (event.seats !== null) {
      void navigate(`${paths.book(host.username, event.slug)}?${formSearch(choice)}`);
      return;
    }
    const { startUtc } = choice;
    hold.mutate(
      { username: host.username, eventSlug: event.slug, startUtc, durationMin: duration },
      {
        onSuccess: (view) => {
          rememberHold(host.username, event.slug, { ...view, startUtc });
          void navigate(`${paths.book(host.username, event.slug)}?${formSearch(choice)}`);
        },
        onError: (error) => {
          if (error instanceof ApiError && SLOT_GONE_CODES.has(error.code)) {
            toast.error('That time was just taken. Please pick another.');
            update({ slot: undefined });
            void queryClient.invalidateQueries({
              queryKey: eventSlotsKey(host.username, event.slug),
            });
          } else {
            toast.error(formErrorMessage(error));
          }
        },
      },
    );
  };

  return (
    <div className="space-y-6">
      <BookingSteps stage="time" />
      <Card className="overflow-hidden shadow-sm">
        <CardContent className="grid p-0 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_minmax(0,17rem)]">
          <div className="space-y-6 app-sage-panel border-b p-5 sm:p-6 lg:border-r lg:border-b-0">
            {link !== undefined && (
              <p className="rounded-lg border border-primary/30 bg-accent px-3 py-2 text-sm font-medium text-accent-foreground">
                {link.label === null ? 'Private link' : `Private link for ${link.label}`}
              </p>
            )}
            {embed?.hideDetails !== true && <EventSummary page={page} duration={duration} />}
            {vacation && <VacationBanner name={host.name} vacation={vacation} />}
            <DurationPicker
              durations={event.durations}
              value={duration}
              onChange={(next) => {
                update({ duration: String(next), slot: undefined });
              }}
            />
          </div>
          <SlotPicker
            username={host.username}
            slug={event.slug}
            linkToken={link?.token}
            duration={duration}
            fixedZone={fixedZone}
            startDate={vacation ? firstDateAfter(vacation) : (link?.dateFrom ?? undefined)}
            search={search}
            update={update}
            pending={hold.isPending}
            onConfirm={confirm}
            columnClassName="p-5 sm:p-6"
            onJoinWaitlist={
              event.waitlist && link === undefined
                ? (target, zone) => {
                    const next = new URLSearchParams({
                      tz: zone,
                      duration: String(duration),
                      ...(target.type === 'SLOT'
                        ? { slot: target.startUtc }
                        : { day: target.date }),
                    });
                    void navigate(
                      `${paths.waitlist(host.username, event.slug)}?${next.toString()}`,
                    );
                  }
                : undefined
            }
            selectedDetail={
              event.seats?.showAttendees === true
                ? (start) => (
                    <AttendeeList username={host.username} slug={event.slug} startUtc={start} />
                  )
                : undefined
            }
          />
        </CardContent>
      </Card>
    </div>
  );
}
