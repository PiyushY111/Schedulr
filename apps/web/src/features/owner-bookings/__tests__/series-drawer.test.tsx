import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BookingDetail, SeriesView } from '@scheduler/shared';

import { API, eventTypeFixture, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 13 M5: a series booking in the owner's drawer. */
vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.parse('2026-10-08T12:00:00Z') }));

const INTRO = eventTypeFixture({ title: 'Weekly sync' });
const WEEKS = ['2026-10-09', '2026-10-16', '2026-10-23'];

const series: SeriesView = {
  freq: 'WEEKLY',
  count: 3,
  timeZone: 'UTC',
  status: 'ACTIVE',
  upcoming: 3,
  occurrences: WEEKS.map((date, index) => ({
    index,
    uid: `bk_${String(index)}`,
    startUtc: `${date}T04:30:00Z`,
    endUtc: `${date}T05:00:00Z`,
    status: 'CONFIRMED',
    moved: false,
  })),
};

const detail = (overrides: Partial<BookingDetail> = {}): BookingDetail => ({
  uid: 'bk_0',
  status: 'CONFIRMED',
  title: 'Weekly sync',
  eventTypeId: INTRO.id,
  startUtc: '2026-10-09T04:30:00Z',
  endUtc: '2026-10-09T05:00:00Z',
  durationMin: 30,
  invitee: { name: 'Sam Lee', email: 'sam@example.com', timeZone: 'Europe/London' },
  guestCount: 0,
  location: { kind: 'google_meet', label: 'Google Meet', text: 'Google Meet', href: null },
  cancelledAt: null,
  cancelledBy: null,
  emailIssue: null,
  needsAttention: null,
  seats: null,
  approvalExpiresAt: null,
  pendingCount: 0,
  attendees: [
    {
      id: 'att-1',
      name: 'Sam Lee',
      email: 'sam@example.com',
      isGuest: false,
      noShow: false,
      status: 'CONFIRMED',
    },
  ],
  answers: [],
  meetingUrl: null,
  ownerNotes: null,
  cancelReason: null,
  singleUseLinkId: null,
  host: { userId: '11111111-1111-4111-8111-111111111111', name: 'Jane Doe' },
  reassignable: false,
  series,
  chain: [],
  history: [],
  emails: [],
  ...overrides,
});

let cancels: unknown[] = [];

beforeEach(() => {
  cancels = [];
  server.use(
    http.get(`${API}/event-types`, () => HttpResponse.json(ok([INTRO]))),
    http.get(`${API}/bookings`, () =>
      HttpResponse.json({
        success: true,
        data: [],
        meta: { nextCursor: null, counts: { upcoming: 0, past: 0, cancelled: 0 } },
      }),
    ),
    http.get(`${API}/bookings/:uid`, () => HttpResponse.json(ok(detail()))),
    http.post(`${API}/bookings/:uid/cancel`, async ({ request }) => {
      cancels.push(await request.json());
      return HttpResponse.json(ok(detail({ status: 'CANCELLED' })));
    }),
  );
});

describe('a series booking in the drawer', () => {
  it('lists the series’ dates, the others linking to their own booking', async () => {
    renderRoute('/app/bookings?booking=bk_0');

    const section = await screen.findByRole('region', { name: 'Weekly, 3 meetings' });
    expect(within(section).getAllByRole('listitem')).toHaveLength(3);
    expect(within(section).getAllByRole('link')).toHaveLength(2);
  });

  it('cancels this date and every later one', async () => {
    const { user } = renderRoute('/app/bookings?booking=bk_0');

    await user.click(await screen.findByRole('button', { name: 'Cancel this and 2 later dates' }));
    await user.click(screen.getByRole('button', { name: 'Cancel booking' }));

    await waitFor(() => {
      expect(cancels).toEqual([{ scope: 'future' }]);
    });
  });

  it('cancels this date only', async () => {
    const { user } = renderRoute('/app/bookings?booking=bk_0');

    await user.click(await screen.findByRole('button', { name: 'Cancel this date' }));
    await user.click(screen.getByRole('button', { name: 'Cancel booking' }));

    await waitFor(() => {
      expect(cancels).toEqual([{}]);
    });
  });

  it('offers no location change for one date', async () => {
    const { user } = renderRoute('/app/bookings?booking=bk_0');

    await user.click(await screen.findByRole('button', { name: 'Booking actions' }));

    expect(
      await screen.findByRole('menuitem', { name: /Resend confirmation to me/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Edit location' })).not.toBeInTheDocument();
  });
});
