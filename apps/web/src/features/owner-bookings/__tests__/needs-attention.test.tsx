import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import type { BookingDetail, BookingListItem } from '@scheduler/shared';

import { API, eventTypeFixture, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 9 M3: bookings whose Google event was moved or deleted outside the app. */
const INTRO = eventTypeFixture({ title: 'Intro call' });
const MOVED = {
  reason: 'moved',
  at: '2026-10-04T12:00:00Z',
  googleStartUtc: '2026-10-09T09:30:00Z',
  googleEndUtc: '2026-10-09T10:00:00Z',
} as const;

const item = (overrides: Partial<BookingListItem> = {}): BookingListItem => ({
  uid: 'bk_1',
  status: 'CONFIRMED',
  title: 'Intro call',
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
  needsAttention: MOVED,
  seats: null,
  approvalExpiresAt: null,
  pendingCount: 0,
  ...overrides,
});

const detail = (overrides: Partial<BookingDetail> = {}): BookingDetail => ({
  ...item(),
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
  series: null,
  chain: [],
  history: [],
  emails: [],
  ...overrides,
});

let listRequests: URLSearchParams[] = [];
let resolved: string[] = [];
let current = detail();

beforeEach(() => {
  listRequests = [];
  resolved = [];
  current = detail();
  server.use(
    http.get(`${API}/event-types`, () => HttpResponse.json(ok([INTRO]))),
    http.get(`${API}/bookings`, ({ request }) => {
      listRequests.push(new URL(request.url).searchParams);
      return HttpResponse.json({
        success: true,
        data: [item({ needsAttention: current.needsAttention })],
        meta: {
          nextCursor: null,
          counts: {
            upcoming: 1,
            past: 0,
            cancelled: 0,
            needsAttention: current.needsAttention ? 1 : 0,
          },
        },
      });
    }),
    http.get(`${API}/bookings/:uid`, () => HttpResponse.json(ok(current))),
    http.post(`${API}/bookings/:uid/resolve-attention`, async ({ request }) => {
      const { action } = (await request.json()) as { action: string };
      resolved.push(action);
      current = { ...current, needsAttention: null };
      return HttpResponse.json(ok(current));
    }),
  );
});

async function open(path = '/app/bookings') {
  const view = renderRoute(path);
  await screen.findByRole('heading', { level: 1, name: 'Bookings', hidden: true });
  return view;
}

describe('needs attention', () => {
  it('marks the row, and filters the list through the URL with a count', async () => {
    const { user, router } = await open();

    expect(await screen.findByText('Changed in Google')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: /Needs attention/ });
    expect(toggle).toHaveTextContent('1');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await user.click(toggle);

    await waitFor(() => {
      expect(listRequests.at(-1)?.get('needsAttention')).toBe('true');
    });
    expect(router.state.location.search).toContain('attention=1');
    expect(screen.getByRole('button', { name: /Needs attention/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('explains a moved event in the drawer, with where Google has it now', async () => {
    await open('/app/bookings?booking=bk_1');

    const banner = await screen.findByRole('region', { name: 'Changed in Google Calendar' });
    expect(banner).toHaveTextContent('moved in your Google Calendar');
    // 09:30Z in Asia/Kolkata (the test owner's zone) is 15:00.
    expect(banner).toHaveTextContent('15:00');
    expect(within(banner).getByRole('button', { name: 'Keep booking' })).toBeInTheDocument();
    expect(within(banner).getByRole('button', { name: 'Cancel booking' })).toBeInTheDocument();
    expect(within(banner).getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
  });

  it('keep: puts the event back and the banner goes away', async () => {
    const { user } = await open('/app/bookings?booking=bk_1');
    const banner = await screen.findByRole('region', { name: 'Changed in Google Calendar' });

    await user.click(within(banner).getByRole('button', { name: 'Keep booking' }));

    await waitFor(() => {
      expect(resolved).toEqual(['keep']);
    });
    await waitFor(() => {
      expect(
        screen.queryByRole('region', { name: 'Changed in Google Calendar' }),
      ).not.toBeInTheDocument();
    });
  });

  it('dismiss: only clears the flag', async () => {
    const { user } = await open('/app/bookings?booking=bk_1');
    const banner = await screen.findByRole('region', { name: 'Changed in Google Calendar' });

    await user.click(within(banner).getByRole('button', { name: 'Dismiss' }));

    await waitFor(() => {
      expect(resolved).toEqual(['dismiss']);
    });
  });

  it('cancel opens the normal cancel dialog (reason, invitee email)', async () => {
    const { user } = await open('/app/bookings?booking=bk_1');
    const banner = await screen.findByRole('region', { name: 'Changed in Google Calendar' });

    await user.click(within(banner).getByRole('button', { name: 'Cancel booking' }));

    expect(
      await screen.findByRole('alertdialog', { name: /Cancel the booking with Sam Lee/ }),
    ).toBeInTheDocument();
    expect(resolved).toEqual([]);
  });

  it('a deleted event says so, without a new time', async () => {
    current = detail({
      needsAttention: { reason: 'deleted', at: MOVED.at, googleStartUtc: null, googleEndUtc: null },
    });
    await open('/app/bookings?booking=bk_1');

    const banner = await screen.findByRole('region', { name: 'Changed in Google Calendar' });
    expect(banner).toHaveTextContent('deleted from your Google Calendar');
  });

  it('has no axe violations with the banner open', async () => {
    const { baseElement } = await open('/app/bookings?booking=bk_1');
    await screen.findByRole('region', { name: 'Changed in Google Calendar' });

    expect((await axe(baseElement)).violations).toEqual([]);
  });
});
