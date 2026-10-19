import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { CalendarCheck, CalendarX2, Download } from 'lucide-react';
import * as React from 'react';

import { BOOKING_TABS } from '@scheduler/shared';
import type { BookingTab } from '@scheduler/shared';
import {
  Alert,
  Badge,
  Button,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@scheduler/ui';

import { EmptyState, PageHeader } from '../../components/page-header.tsx';
import { meQueryOptions } from '../../features/auth/api.ts';
import { bookingsQuery, exportCsvUrl } from '../../features/owner-bookings/api/queries.ts';
import { BookingDrawer } from '../../features/owner-bookings/components/booking-drawer.tsx';
import { BookingsFilters } from '../../features/owner-bookings/components/bookings-filters.tsx';
import { BookingsList } from '../../features/owner-bookings/components/bookings-list.tsx';
import { PendingList } from '../../features/owner-bookings/components/pending-list.tsx';
import { uniqueByUid } from '../../features/owner-bookings/lib.ts';
import { useBookingsParams } from '../../features/owner-bookings/use-bookings-params.ts';
import { formErrorMessage } from '../../lib/form-errors.ts';
import { detectBrowserZone, parseZone } from '../../lib/time.ts';

const TAB_LABELS: Record<BookingTab, string> = {
  upcoming: 'Upcoming',
  past: 'Past',
  cancelled: 'Cancelled',
  pending: 'Pending',
};

const EMPTY: Record<BookingTab, string> = {
  upcoming: 'No upcoming bookings. Share your booking page to get some.',
  past: 'No past bookings yet.',
  cancelled: 'No cancelled bookings.',
  pending: 'Nothing waiting for your approval.',
};

/** `/app/bookings`: upcoming, past and cancelled bookings, searchable, one drawer per booking. */
export function BookingsPage() {
  const { data: me } = useQuery(meQueryOptions);
  const { filters, raw, booking, set } = useBookingsParams();
  const list = useInfiniteQuery(bookingsQuery(filters));
  const zone = parseZone(me?.timeZone ?? detectBrowserZone());
  const hour12 = me?.timeFormat === 'H12';
  const locale = me?.locale ?? 'en';
  const counts = list.data?.pages[0]?.meta.counts;
  const bookings = uniqueByUid(list.data?.pages.map((page) => page.data) ?? []);
  const filtered = Boolean(
    filters.q ?? filters.eventTypeId ?? filters.from ?? filters.to ?? filters.needsAttention,
  );
  const attentionCount = counts?.needsAttention ?? 0;
  const attentionOnly = filters.needsAttention !== undefined;
  /** The row that opened the drawer gets focus back when it closes. */
  const opener = React.useRef<HTMLElement | null>(null);

  return (
    <div>
      <PageHeader
        title="Bookings"
        description="Every meeting people have booked with you. Open one to see its details, emails and history."
        actions={
          // A plain link: the browser streams the file (Phase 10 M3), same filters as the list.
          <Button asChild variant="outline">
            <a href={exportCsvUrl(filters)} download>
              <Download aria-hidden="true" />
              Export CSV
            </a>
          </Button>
        }
      />
      <Tabs
        value={filters.tab}
        onValueChange={(tab) => {
          set({ tab });
        }}
      >
        <TabsList aria-label="Booking lists">
          {BOOKING_TABS.map((tab) => (
            <TabsTrigger key={tab} value={tab}>
              {TAB_LABELS[tab]}
              {counts?.[tab] !== undefined && (
                <Badge
                  variant="secondary"
                  className="ml-2"
                  aria-label={`${String(counts[tab])} bookings`}
                >
                  {counts[tab]}
                </Badge>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        {/* One panel per tab (the tabs point at them); only the active one has content. */}
        {BOOKING_TABS.map((tab) => (
          <TabsContent
            key={tab}
            value={tab}
            forceMount
            hidden={tab !== filters.tab}
            className="mt-5 space-y-5"
          >
            {tab === filters.tab && (
              <>
                <div className="space-y-4 rounded-xl border bg-card p-4">
                  {(attentionCount > 0 || attentionOnly) && (
                    <Button
                      type="button"
                      size="sm"
                      variant={attentionOnly ? 'default' : 'outline'}
                      aria-pressed={attentionOnly}
                      className="gap-2"
                      onClick={() => {
                        set({ attention: attentionOnly ? undefined : '1' });
                      }}
                    >
                      <CalendarX2 className="h-4 w-4" aria-hidden="true" />
                      Needs attention
                      <Badge variant="secondary" aria-label={`${String(attentionCount)} bookings`}>
                        {attentionCount}
                      </Badge>
                    </Button>
                  )}
                  <BookingsFilters values={raw} onChange={set} />
                </div>
                {list.isPending && (
                  <div role="status" aria-label="Loading bookings" className="space-y-3">
                    <Skeleton className="h-28 w-full rounded-xl" />
                    <Skeleton className="h-28 w-full rounded-xl" />
                  </div>
                )}
                {list.isError && (
                  <Alert role="alert" className="flex items-center justify-between gap-4">
                    <span>{formErrorMessage(list.error)}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        void list.refetch();
                      }}
                    >
                      Try again
                    </Button>
                  </Alert>
                )}
                {list.isSuccess && bookings.length === 0 && (
                  <EmptyState
                    icon={<CalendarCheck />}
                    title={filtered ? 'No bookings match these filters.' : EMPTY[filters.tab]}
                  >
                    {filtered
                      ? 'Clear a filter or search for something else.'
                      : 'Share your booking page and new meetings will show up here.'}
                  </EmptyState>
                )}
                {bookings.length > 0 && filters.tab === 'pending' && (
                  <PendingList
                    bookings={bookings}
                    zone={zone}
                    hour12={hour12}
                    locale={locale}
                    onOpen={(uid) => {
                      opener.current =
                        document.activeElement instanceof HTMLElement
                          ? document.activeElement
                          : null;
                      set({ booking: uid });
                    }}
                  />
                )}
                {bookings.length > 0 && filters.tab !== 'pending' && (
                  <BookingsList
                    bookings={bookings}
                    zone={zone}
                    hour12={hour12}
                    locale={locale}
                    onOpen={(uid) => {
                      opener.current =
                        document.activeElement instanceof HTMLElement
                          ? document.activeElement
                          : null;
                      set({ booking: uid });
                    }}
                  />
                )}
                {list.hasNextPage && (
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    disabled={list.isFetchingNextPage}
                    onClick={() => {
                      void list.fetchNextPage();
                    }}
                  >
                    {list.isFetchingNextPage ? 'Loading…' : 'Load more'}
                  </Button>
                )}
              </>
            )}
          </TabsContent>
        ))}
      </Tabs>
      <BookingDrawer
        uid={booking}
        zone={zone}
        hour12={hour12}
        locale={locale}
        onClose={() => {
          set({ booking: undefined });
        }}
        onClosed={() => {
          opener.current?.focus();
          opener.current = null;
        }}
      />
    </div>
  );
}
