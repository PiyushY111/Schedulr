import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { BookingDetail } from '@scheduler/shared';

import { API, eventTypeFixture, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 10 M3: the drawer's actions (request reschedule, location, resend, no-show) and CSV. */
const clock = vi.hoisted(() => ({ at: Date.parse('2026-10-08T12:00:00Z') }));
vi.mock('../../../lib/clock.ts', () => ({ now: () => clock.at }));

const INTRO = eventTypeFixture({ title: 'Intro call' });
const START = '2026-10-09T04:30:00Z';

const detail = (overrides: Partial<BookingDetail> = {}): BookingDetail => ({
  uid: 'bk_1',
  status: 'CONFIRMED',
  title: 'Intro call',
  eventTypeId: INTRO.id,
  startUtc: START,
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
  series: null,
  chain: [],
  history: [],
  emails: [],
  ...overrides,
});

let current = detail();
const sent: { path: string; method: string; body: unknown }[] = [];

beforeEach(() => {
  current = detail();
  sent.length = 0;
  clock.at = Date.parse('2026-10-08T12:00:00Z');
  const record = async (request: Request, path: string) => {
    const body: unknown = await request.json();
    sent.push({ path, method: request.method, body });
    return body;
  };
  server.use(
    http.get(`${API}/event-types`, () => HttpResponse.json(ok([INTRO]))),
    http.get(`${API}/bookings`, () =>
      HttpResponse.json({
        success: true,
        data: [],
        meta: { nextCursor: null, counts: { upcoming: 0, past: 0, cancelled: 0 } },
      }),
    ),
    http.get(`${API}/bookings/:uid`, () => HttpResponse.json(ok(current))),
    http.post(`${API}/bookings/:uid/request-reschedule`, async ({ request }) => {
      const body = (await record(request, 'request-reschedule')) as { message?: string };
      current = { ...current, status: 'CANCELLED', cancelReason: body.message ?? null };
      return HttpResponse.json(ok(current));
    }),
    http.patch(`${API}/bookings/:uid/location`, async ({ request }) => {
      await record(request, 'location');
      current = {
        ...current,
        location: { kind: 'in_person', label: 'In person', text: '1 Main St', href: null },
      };
      return HttpResponse.json(ok(current));
    }),
    http.post(`${API}/bookings/:uid/resend-confirmation`, async ({ request }) => {
      await record(request, 'resend');
      return HttpResponse.json(ok(current));
    }),
    http.post(`${API}/bookings/:uid/attendees/:attendeeId/no-show`, async ({ request, params }) => {
      const body = (await record(request, `no-show/${String(params.attendeeId)}`)) as {
        noShow: boolean;
      };
      current = {
        ...current,
        attendees: current.attendees.map((attendee) => ({ ...attendee, noShow: body.noShow })),
      };
      return HttpResponse.json(ok(current));
    }),
  );
});

async function openDrawer() {
  const view = renderRoute('/app/bookings?booking=bk_1');
  const drawer = await screen.findByRole('dialog', { name: 'Sam Lee' });
  return { ...view, drawer };
}

async function choose(user: ReturnType<typeof renderRoute>['user'], action: string) {
  await user.click(screen.getByRole('button', { name: 'Booking actions' }));
  await user.click(await screen.findByRole('menuitem', { name: action }));
}

describe('booking actions in the drawer', () => {
  it('requests a reschedule with a note and shows the booking cancelled', async () => {
    const { user, drawer } = await openDrawer();

    await choose(user, 'Request reschedule');
    const dialog = await screen.findByRole('alertdialog', {
      name: /ask Sam Lee to pick a new time/i,
    });
    await user.type(within(dialog).getByLabelText('Note to the invitee (optional)'), 'Sorry!');
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }));

    await waitFor(() => {
      expect(sent).toEqual([
        { path: 'request-reschedule', method: 'POST', body: { message: 'Sorry!' } },
      ]);
    });
    expect(await within(drawer).findByText('Cancelled')).toBeInTheDocument();
  });

  it('edits the location without emailing', async () => {
    const { user } = await openDrawer();

    await choose(user, 'Edit location');
    const dialog = await screen.findByRole('alertdialog', { name: 'Change the location' });
    await user.selectOptions(within(dialog).getByLabelText('Where'), 'in_person');
    await user.type(within(dialog).getByLabelText('Address'), '1 Main St');
    await user.click(within(dialog).getByRole('checkbox', { name: /email the invitee/i }));
    await user.click(within(dialog).getByRole('button', { name: 'Save location' }));

    await waitFor(() => {
      expect(sent).toEqual([
        {
          path: 'location',
          method: 'PATCH',
          body: { location: { kind: 'in_person', address: '1 Main St' }, notify: false },
        },
      ]);
    });
  });

  it('resends the confirmation and shows the limit message on 429', async () => {
    const { user } = await openDrawer();

    await choose(user, 'Resend confirmation to the invitee');
    await waitFor(() => {
      expect(sent).toEqual([{ path: 'resend', method: 'POST', body: { audience: 'invitee' } }]);
    });

    server.use(
      http.post(`${API}/bookings/:uid/resend-confirmation`, () =>
        HttpResponse.json(failure('RATE_LIMITED', 'Too many requests'), {
          status: 429,
          headers: { 'Retry-After': '1800' },
        }),
      ),
    );
    await choose(user, 'Resend confirmation to me');
    expect(await screen.findByText(/resent too often/i)).toBeInTheDocument();
  });

  it('offers no-show only after the start, and toggles it per attendee', async () => {
    const before = await openDrawer();
    expect(within(before.drawer).queryByRole('button', { name: /no-show/i })).toBeNull();
    before.unmount();

    clock.at = Date.parse(START) + 60_000;
    const { user, drawer } = await openDrawer();
    await user.click(within(drawer).getByRole('button', { name: 'Mark Sam Lee as a no-show' }));

    await waitFor(() => {
      expect(sent).toEqual([{ path: 'no-show/att-1', method: 'POST', body: { noShow: true } }]);
    });
    expect(
      await within(drawer).findByRole('button', { name: 'Sam Lee came after all' }),
    ).toBeInTheDocument();
  });

  it('has no accessibility violations with the menu closed', async () => {
    const { drawer } = await openDrawer();

    expect((await axe(drawer)).violations).toEqual([]);
  });
});

describe('CSV export', () => {
  it('links to the export with the current filters', async () => {
    renderRoute(`/app/bookings?tab=past&eventTypeId=${INTRO.id}&q=sam`);

    const link = await screen.findByRole('link', { name: 'Export CSV' });
    const url = new URL(link.getAttribute('href') ?? '', window.location.origin);
    expect(url.pathname).toBe('/api/v1/bookings/export.csv');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      tab: 'past',
      eventTypeId: INTRO.id,
      q: 'sam',
    });
  });
});

describe('booked with a single-use link (Phase 11 M2, D3)', () => {
  it('creates a fresh link for the same person and copies it', async () => {
    current = detail({ singleUseLinkId: 'link-1' });
    server.use(
      http.post(`${API}/links/link-1/duplicate`, () =>
        HttpResponse.json(ok({ id: 'link-2', url: 'https://cal.test/l/fresh', state: 'active' }), {
          status: 201,
        }),
      ),
    );
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const { user, drawer } = await openDrawer();

    await user.click(
      within(drawer).getByRole('button', { name: 'Create a new link for this person' }),
    );

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('https://cal.test/l/fresh');
    });
  });

  it('offers nothing for a booking made on the public page', async () => {
    const { drawer } = await openDrawer();

    expect(
      within(drawer).queryByRole('button', { name: 'Create a new link for this person' }),
    ).not.toBeInTheDocument();
  });
});

describe('group sessions in the drawer (Phase 12)', () => {
  const people = [
    {
      id: 'att-a',
      name: 'Ann Lee',
      email: 'ann@example.com',
      isGuest: false,
      noShow: false,
      status: 'CONFIRMED' as const,
    },
    {
      id: 'att-b',
      name: 'Bob Ray',
      email: 'bob@example.com',
      isGuest: false,
      noShow: false,
      status: 'CONFIRMED' as const,
    },
    {
      id: 'att-c',
      name: 'Cat Moe',
      email: 'cat@example.com',
      isGuest: false,
      noShow: false,
      status: 'CANCELLED' as const,
    },
  ];

  beforeEach(() => {
    current = detail({
      title: 'Workshop',
      seats: { limit: 10, taken: 2 },
      attendees: people,
      answers: [{ label: 'Company', value: 'Acme', attendeeId: 'att-a' }],
    });
    server.use(
      http.post(
        `${API}/bookings/:uid/attendees/:attendeeId/cancel`,
        async ({ request, params }) => {
          sent.push({
            path: `cancel/${String(params.attendeeId)}`,
            method: request.method,
            body: await request.json(),
          });
          current = {
            ...current,
            seats: { limit: 10, taken: 1 },
            attendees: current.attendees.map((a) =>
              a.id === params.attendeeId ? { ...a, status: 'CANCELLED' as const } : a,
            ),
          };
          return HttpResponse.json(ok(current));
        },
      ),
    );
  });

  it('lists the seats, each attendee with their answers, and who gave up their seat', async () => {
    renderRoute('/app/bookings?booking=bk_1');
    const drawer = await screen.findByRole('dialog', { name: 'Workshop' });

    expect(within(drawer).getByText('· 2 / 10 seats')).toBeInTheDocument();
    expect(within(drawer).getByText('ann@example.com')).toBeInTheDocument();
    expect(within(drawer).getByText('Acme')).toBeInTheDocument();
    expect(within(drawer).getByText('Cat Moe')).toBeInTheDocument();
    expect(within(drawer).getAllByRole('button', { name: 'Cancel seat' })).toHaveLength(2);
    expect(
      within(drawer).getByRole('button', { name: 'Cancel the whole session' }),
    ).toBeInTheDocument();
  });

  it('gives one seat back with a reason', async () => {
    const { user } = renderRoute('/app/bookings?booking=bk_1');
    const drawer = await screen.findByRole('dialog', { name: 'Workshop' });

    const [annSeat] = within(drawer).getAllByRole('button', { name: 'Cancel seat' });
    if (annSeat === undefined) throw new Error('No "Cancel seat" button');
    await user.click(annSeat);
    const dialog = await screen.findByRole('alertdialog', { name: /Cancel Ann Lee's seat/ });
    await user.type(within(dialog).getByRole('textbox'), 'Full cohort');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel booking' }));

    await waitFor(() => {
      expect(sent).toEqual([
        { path: 'cancel/att-a', method: 'POST', body: { reason: 'Full cohort' } },
      ]);
    });
    expect(await within(drawer).findByText('· 1 / 10 seats')).toBeInTheDocument();
  });

  it('offers no whole-group reschedule request or "resend to the invitee"', async () => {
    const { user } = renderRoute('/app/bookings?booking=bk_1');
    await screen.findByRole('dialog', { name: 'Workshop' });

    await user.click(screen.getByRole('button', { name: 'Booking actions' }));

    expect(await screen.findByRole('menuitem', { name: 'Edit location' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Request reschedule' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /to the invitee/ })).toBeNull();
  });
});

describe('reassigning a round-robin booking (Phase 13 M3)', () => {
  const KIM = '66666666-6666-4666-8666-666666666666';

  beforeEach(() => {
    current = detail({ reassignable: true });
    server.use(
      http.get(`${API}/event-types/:id/hosts`, () =>
        HttpResponse.json(
          ok({
            hosts: {
              kind: 'ROUND_ROBIN',
              hosts: [
                {
                  userId: current.host.userId,
                  name: current.host.name,
                  email: 'jane@example.com',
                  avatarUrl: null,
                  role: 'OWNER',
                  active: true,
                  priority: 2,
                  weight: 100,
                },
                {
                  userId: KIM,
                  name: 'Kim',
                  email: 'kim@example.com',
                  avatarUrl: null,
                  role: 'CO_HOST',
                  active: true,
                  priority: 2,
                  weight: 100,
                },
              ],
            },
          }),
        ),
      ),
      http.post(`${API}/bookings/:uid/reassign`, async ({ request }) => {
        const body = (await request.json()) as { userId?: string };
        sent.push({ path: 'reassign', method: 'POST', body });
        current = { ...current, host: { userId: body.userId ?? KIM, name: 'Kim' } };
        return HttpResponse.json(ok(current));
      }),
    );
  });

  it('moves it to the chosen host and shows the new host', async () => {
    const { user } = renderRoute('/app/bookings?booking=bk_1');

    await user.click(await screen.findByRole('button', { name: 'Reassign' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reassign booking' });
    await user.click(within(dialog).getByRole('radio', { name: 'Kim' }));
    await user.click(within(dialog).getByRole('button', { name: 'Reassign' }));

    await waitFor(() => {
      expect(sent).toEqual([{ path: 'reassign', method: 'POST', body: { userId: KIM } }]);
    });
    expect(await screen.findByText('Kim')).toBeInTheDocument();
  });

  it('offers no Reassign for other bookings', async () => {
    current = detail({ reassignable: false });
    renderRoute('/app/bookings?booking=bk_1');

    expect(await screen.findByText(current.host.name)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reassign' })).not.toBeInTheDocument();
  });
});
