import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import type { BookingDetail, BookingListItem } from '@scheduler/shared';

import { API, eventTypeFixture, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

const INTRO = eventTypeFixture({ title: 'Intro call' });

const item = (n: number, overrides: Partial<BookingListItem> = {}): BookingListItem => ({
  uid: `bk_${String(n)}`,
  status: 'CONFIRMED',
  title: 'Intro call',
  eventTypeId: INTRO.id,
  // 04:30Z = 10:00 in Kolkata (the owner's zone); days 9, 9, 12, 13…
  startUtc: `2026-10-${String(n < 3 ? 9 : 9 + n).padStart(2, '0')}T0${String(3 + n)}:30:00Z`,
  endUtc: `2026-10-${String(n < 3 ? 9 : 9 + n).padStart(2, '0')}T0${String(4 + n)}:00:00Z`,
  durationMin: 30,
  invitee: {
    name: `Invitee ${String(n)}`,
    email: `invitee${String(n)}@example.com`,
    timeZone: 'Europe/London',
  },
  guestCount: 0,
  location: { kind: 'google_meet', label: 'Google Meet', text: 'Google Meet', href: null },
  cancelledAt: null,
  cancelledBy: null,
  emailIssue: null,
  needsAttention: null,
  seats: null,
  approvalExpiresAt: null,
  pendingCount: 0,
  ...overrides,
});

const detail = (overrides: Partial<BookingDetail> = {}): BookingDetail => ({
  ...item(1),
  attendees: [
    {
      id: 'att-1',
      name: 'Invitee 1',
      email: 'invitee1@example.com',
      isGuest: false,
      noShow: false,
      status: 'CONFIRMED',
    },
    {
      id: 'att-2',
      name: 'guest@example.com',
      email: 'guest@example.com',
      isGuest: true,
      noShow: false,
      status: 'CONFIRMED',
    },
  ],
  answers: [{ label: 'Company', value: 'Acme', attendeeId: null }],
  meetingUrl: 'https://meet.google.com/abc-defg-hij',
  ownerNotes: null,
  cancelReason: null,
  singleUseLinkId: null,
  host: { userId: '11111111-1111-4111-8111-111111111111', name: 'Jane Doe' },
  reassignable: false,
  series: null,
  chain: [],
  history: [{ type: 'CREATED', actor: 'invitee', at: '2026-10-01T10:00:00Z', detail: null }],
  emails: [],
  ...overrides,
});

const COUNTS = { upcoming: 3, past: 5, cancelled: 1 };
let listRequests: URLSearchParams[] = [];
let current = detail();

function serve() {
  listRequests = [];
  current = detail();
  server.use(
    http.get(`${API}/event-types`, () => HttpResponse.json(ok([INTRO]))),
    http.get(`${API}/bookings`, ({ request }) => {
      const query = new URL(request.url).searchParams;
      listRequests.push(query);
      const second = query.get('cursor') === 'c2';
      return HttpResponse.json({
        success: true,
        // Page two repeats the last row of page one (as a shifted keyset can).
        data: second ? [item(2), item(3)] : [item(1), item(2)],
        meta: { nextCursor: second ? null : 'c2', counts: COUNTS },
      });
    }),
    http.get(`${API}/bookings/:uid`, () => HttpResponse.json(ok(current))),
    http.post(`${API}/bookings/:uid/cancel`, async ({ request }) => {
      const { reason } = (await request.json()) as { reason?: string };
      current = { ...current, status: 'CANCELLED', cancelReason: reason ?? null };
      return HttpResponse.json(ok(current));
    }),
    http.patch(`${API}/bookings/:uid/notes`, async ({ request }) => {
      const { ownerNotes } = (await request.json()) as { ownerNotes: string | null };
      current = { ...current, ownerNotes };
      return HttpResponse.json(ok(current));
    }),
  );
}

beforeEach(serve);

async function open(path = '/app/bookings') {
  const view = renderRoute(path);
  // `hidden`: an open drawer hides the page from the accessibility tree.
  await screen.findByRole('heading', { level: 1, name: 'Bookings', hidden: true });
  return view;
}

const rowNames = () =>
  screen
    .getAllByRole('button')
    .map((button) => /Invitee \d/.exec(button.textContent)?.[0])
    .filter(Boolean);

describe('owner bookings /app/bookings', () => {
  it('is in the owner navigation', async () => {
    renderRoute('/app');

    expect((await screen.findAllByRole('link', { name: /Bookings/ }))[0]).toHaveAttribute(
      'href',
      '/app/bookings',
    );
  });

  it('shows the tabs with counts and switches tab through the URL', async () => {
    const { user, router } = await open();

    const tab = await screen.findByRole('tab', { name: /Past/ });
    expect(tab).toHaveTextContent('5');
    await user.click(tab);

    await waitFor(() => {
      expect(listRequests.at(-1)?.get('tab')).toBe('past');
    });
    expect(router.state.location.search).toBe('?tab=past');
  });

  it('groups rows under day headings in the owner zone', async () => {
    await open();

    const day = await screen.findByRole('region', { name: 'Friday, October 9, 2026' });
    expect(within(day).getAllByRole('button')).toHaveLength(2);
    expect(within(day).getByRole('button', { name: /Invitee 1/ })).toHaveTextContent(
      '10:00 – 10:30',
    );
  });

  it('loads more pages without duplicate rows', async () => {
    const { user } = await open();
    await screen.findByRole('button', { name: /Invitee 2/ });

    await user.click(screen.getByRole('button', { name: 'Load more' }));

    await screen.findByRole('button', { name: /Invitee 3/ });
    expect(rowNames()).toEqual(['Invitee 1', 'Invitee 2', 'Invitee 3']);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(listRequests.at(-1)?.get('cursor')).toBe('c2');
  });

  it('debounces the search and sends every filter as a query parameter', async () => {
    const { user, router } = await open();
    await screen.findByRole('button', { name: /Invitee 1/ });

    await user.selectOptions(screen.getByLabelText('Event type'), INTRO.id);
    await user.type(screen.getByLabelText('From'), '2026-10-01');
    // Let the date filter's own request land before counting the search's requests.
    await waitFor(() => {
      expect(listRequests.at(-1)?.get('from')).toBe('2026-10-01');
    });
    const before = listRequests.length;
    // Three edits with no time between them: one request after the pause, not three.
    const search = screen.getByLabelText('Search');
    for (const value of ['an', 'ann-', 'ann']) fireEvent.change(search, { target: { value } });

    await waitFor(() => {
      expect(listRequests.at(-1)?.get('q')).toBe('ann');
    });
    const typed = listRequests.slice(before).filter((query) => query.has('q'));
    expect(typed.map((query) => query.get('q'))).toEqual(['ann']);
    expect(Object.fromEntries(typed[0] ?? [])).toEqual({
      tab: 'upcoming',
      q: 'ann',
      eventTypeId: INTRO.id,
      from: '2026-10-01',
    });
    expect(router.state.location.search).toContain('q=ann');
  });

  it('opens the drawer from a row and gives focus back on close', async () => {
    const { user, router } = await open();
    const row = await screen.findByRole('button', { name: /Invitee 1/ });

    await user.click(row);

    const drawer = await screen.findByRole('dialog', { name: 'Invitee 1' });
    expect(within(drawer).getByText('Acme')).toBeInTheDocument();
    expect(within(drawer).getByText('guest@example.com')).toBeInTheDocument();
    expect(within(drawer).getByRole('link', { name: 'Join meeting' })).toHaveAttribute(
      'href',
      'https://meet.google.com/abc-defg-hij',
    );
    expect(within(drawer).getByText('Booked')).toBeInTheDocument();
    expect(router.state.location.search).toBe('?booking=bk_1');

    await user.keyboard('{Escape}');

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(router.state.location.search).toBe('');
    await waitFor(() => {
      expect(row).toHaveFocus();
    });
  });

  it('opens the drawer from a deep link', async () => {
    await open('/app/bookings?booking=bk_1');

    expect(await screen.findByRole('dialog', { name: 'Invitee 1' })).toBeInTheDocument();
  });

  it('flags a booking whose email bounced, in the row and in the drawer with its emails', async () => {
    const issue = { kind: 'BOUNCED' as const, at: '2026-10-01T10:05:00Z' };
    server.use(
      http.get(`${API}/bookings`, () =>
        HttpResponse.json({
          success: true,
          data: [item(1, { emailIssue: issue }), item(2)],
          meta: { nextCursor: null, counts: COUNTS },
        }),
      ),
      http.get(`${API}/bookings/:uid`, () =>
        HttpResponse.json(
          ok(
            detail({
              emailIssue: issue,
              emails: [
                {
                  id: 'm1',
                  template: 'booking.confirmed.invitee',
                  to: 'invitee1@example.com',
                  status: 'BOUNCED',
                  createdAt: '2026-10-01T10:00:00Z',
                  sentAt: null,
                  lastEvent: {
                    type: 'BOUNCED_SYNC',
                    at: '2026-10-01T10:05:00Z',
                    summary: '550 5.1.1 User unknown',
                  },
                },
              ],
            }),
          ),
        ),
      ),
    );
    await open();

    const flagged = await screen.findByRole('button', { name: /Invitee 1/ });
    const clean = screen.getByRole('button', { name: /Invitee 2/ });
    expect(within(flagged).getByText('Email bounced')).toBeInTheDocument();
    expect(within(clean).queryByText('Email bounced')).not.toBeInTheDocument();

    fireEvent.click(flagged);
    const drawer = await screen.findByRole('dialog', { name: 'Invitee 1' });
    const emails = within(drawer).getByRole('region', { name: 'Emails' });
    expect(within(drawer).getByText(/address may be wrong/)).toBeInTheDocument();
    expect(within(emails).getByRole('link', { name: /Confirmation/ })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/app\/email\/messages\//),
    );
    expect(within(emails).getByText('Bounced')).toBeInTheDocument();
    expect(within(emails).getByText('550 5.1.1 User unknown')).toBeInTheDocument();
    expect((await axe(drawer)).violations).toEqual([]);
  });

  it('cancels a booking, refreshes the list and shows it cancelled', async () => {
    const { user } = await open('/app/bookings?booking=bk_1');
    const drawer = await screen.findByRole('dialog', { name: 'Invitee 1' });
    const before = listRequests.length;

    await user.click(within(drawer).getByRole('button', { name: 'Cancel booking' }));
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Cancel the booking with Invitee 1?',
    });
    await user.type(within(confirm).getByLabelText(/Reason/), 'Double booked');
    await user.click(within(confirm).getByRole('button', { name: 'Cancel booking' }));

    expect(
      await screen.findByText('Booking cancelled. The invitee has been told.'),
    ).toBeInTheDocument();
    expect(await within(drawer).findByText('Cancelled')).toBeInTheDocument();
    expect(within(drawer).getByText('Cancellation reason: Double booked')).toBeInTheDocument();
    await waitFor(() => {
      expect(listRequests.length).toBeGreaterThan(before);
    });
  });

  it('autosaves private notes and offers a retry when saving fails', async () => {
    const { user } = await open('/app/bookings?booking=bk_1');
    const drawer = await screen.findByRole('dialog', { name: 'Invitee 1' });

    await user.type(within(drawer).getByLabelText('Private notes'), 'Prefers mornings');

    expect(await within(drawer).findByText('Saved')).toBeInTheDocument();
    expect(current.ownerNotes).toBe('Prefers mornings');

    server.use(
      http.patch(`${API}/bookings/:uid/notes`, () =>
        HttpResponse.json(failure('INTERNAL', 'boom'), { status: 500 }),
      ),
    );
    await user.type(within(drawer).getByLabelText('Private notes'), '!');

    expect(await within(drawer).findByText(/Could not save/)).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('shows an empty state per tab', async () => {
    server.use(
      http.get(`${API}/bookings`, () =>
        HttpResponse.json({ success: true, data: [], meta: { nextCursor: null, counts: COUNTS } }),
      ),
    );
    await open('/app/bookings?tab=cancelled');

    expect(await screen.findByText('No cancelled bookings.')).toBeInTheDocument();
  });

  it('has no axe violations on the list', async () => {
    const { container } = await open();
    await screen.findByRole('button', { name: /Invitee 1/ });

    expect((await axe(container)).violations).toEqual([]);
  });

  it('has no axe violations in the drawer', async () => {
    const { baseElement } = await open('/app/bookings?booking=bk_1');
    await screen.findByRole('dialog', { name: 'Invitee 1' });

    expect((await axe(baseElement)).violations).toEqual([]);
  });
});
