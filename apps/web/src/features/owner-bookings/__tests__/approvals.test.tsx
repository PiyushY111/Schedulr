import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BookingDetail, BookingListItem, PublicApprovalView } from '@scheduler/shared';

import { API, eventTypeFixture, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 12 M2: the Pending tab, approving in the drawer, and the email's confirm page. */
vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.parse('2026-10-08T12:00:00Z') }));

const INTRO = eventTypeFixture({ title: 'Intro call' });

const item = (n: number, overrides: Partial<BookingListItem> = {}): BookingListItem => ({
  uid: `bk_${String(n)}`,
  status: 'PENDING',
  title: 'Intro call',
  eventTypeId: INTRO.id,
  startUtc: `2026-10-09T0${String(3 + n)}:30:00Z`,
  endUtc: `2026-10-09T0${String(4 + n)}:00:00Z`,
  durationMin: 30,
  invitee: { name: `Priya ${String(n)}`, email: `p${String(n)}@example.com`, timeZone: 'UTC' },
  guestCount: 0,
  location: { kind: 'google_meet', label: 'Google Meet', text: 'Google Meet', href: null },
  cancelledAt: null,
  cancelledBy: null,
  emailIssue: null,
  needsAttention: null,
  seats: null,
  approvalExpiresAt: '2026-10-08T17:00:00Z',
  pendingCount: 0,
  ...overrides,
});

const detail = (overrides: Partial<BookingDetail> = {}): BookingDetail => ({
  ...item(1),
  attendees: [
    {
      id: 'att-1',
      name: 'Priya 1',
      email: 'p1@example.com',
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

const sent: { path: string; body: unknown }[] = [];
let current = detail();

beforeEach(() => {
  sent.length = 0;
  current = detail();
  server.use(
    http.get(`${API}/event-types`, () => HttpResponse.json(ok([INTRO]))),
    http.get(`${API}/bookings`, () =>
      HttpResponse.json({
        success: true,
        data: [item(1), item(2)],
        meta: { nextCursor: null, counts: { upcoming: 0, past: 0, cancelled: 0, pending: 2 } },
      }),
    ),
    http.get(`${API}/bookings/:uid`, () => HttpResponse.json(ok(current))),
    http.post(`${API}/bookings/:uid/approve`, async ({ request, params }) => {
      sent.push({ path: `approve/${String(params.uid)}`, body: await request.json() });
      current = { ...current, status: 'CONFIRMED', approvalExpiresAt: null };
      return HttpResponse.json(ok(current));
    }),
    http.post(`${API}/bookings/:uid/decline`, async ({ request, params }) => {
      sent.push({ path: `decline/${String(params.uid)}`, body: await request.json() });
      current = { ...current, status: 'DECLINED' };
      return HttpResponse.json(ok(current));
    }),
    http.post(`${API}/bookings/approvals`, async ({ request }) => {
      const body = (await request.json()) as { items: { uid: string }[] };
      sent.push({ path: 'bulk', body });
      return HttpResponse.json(ok(body.items.map(({ uid }) => ({ uid, ok: true }))));
    }),
  );
});

describe('the Pending tab', () => {
  it('lists requests with how long they wait, and approves one in a click', async () => {
    const { user } = renderRoute('/app/bookings?tab=pending');

    expect(await screen.findByText('Priya 1')).toBeInTheDocument();
    expect(screen.getAllByText('Expires in 5 h')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Approve Priya 1' }));

    await waitFor(() => {
      expect(sent).toEqual([{ path: 'approve/bk_1', body: {} }]);
    });
  });

  it('declines with a note', async () => {
    const { user } = renderRoute('/app/bookings?tab=pending');

    await user.click(await screen.findByRole('button', { name: 'Decline Priya 2' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: /Decline the request from Priya 2/,
    });
    await user.type(within(dialog).getByRole('textbox'), 'Fully booked');
    await user.click(within(dialog).getByRole('button', { name: 'Decline' }));

    await waitFor(() => {
      expect(sent).toEqual([{ path: 'decline/bk_2', body: { reason: 'Fully booked' } }]);
    });
  });

  it('approves the selected requests together', async () => {
    const { user } = renderRoute('/app/bookings?tab=pending');

    await user.click(await screen.findByRole('checkbox', { name: 'Select all' }));
    await user.click(screen.getByRole('button', { name: 'Approve selected (2)' }));

    await waitFor(() => {
      expect(sent).toEqual([
        { path: 'bulk', body: { action: 'approve', items: [{ uid: 'bk_1' }, { uid: 'bk_2' }] } },
      ]);
    });
  });
});

describe('a request in the drawer', () => {
  it('says who waits and approves', async () => {
    const { user } = renderRoute('/app/bookings?tab=pending&booking=bk_1');
    const drawer = await screen.findByRole('dialog', { name: 'Priya 1' });

    expect(within(drawer).getByText(/Priya 1 is waiting for your answer/)).toBeInTheDocument();
    await user.click(within(drawer).getByRole('button', { name: 'Approve' }));

    expect(await within(drawer).findByText('Confirmed')).toBeInTheDocument();
    expect(sent).toEqual([{ path: 'approve/bk_1', body: {} }]);
  });
});

describe('deciding more than one request', () => {
  it('declines the chosen requests together and says which were already decided', async () => {
    server.use(
      http.post(`${API}/bookings/approvals`, async ({ request }) => {
        const body = (await request.json()) as { items: { uid: string }[] };
        sent.push({ path: 'bulk', body });
        return HttpResponse.json(
          ok([
            { uid: 'bk_1', ok: true },
            { uid: 'bk_2', ok: false, code: 'CONFLICT' },
          ]),
        );
      }),
    );
    const { user } = renderRoute('/app/bookings?tab=pending');

    await user.click(
      await screen.findByRole('checkbox', { name: 'Select the request from Priya 1' }),
    );
    await user.click(screen.getByRole('checkbox', { name: 'Select the request from Priya 2' }));
    await user.click(screen.getByRole('button', { name: 'Decline selected' }));

    expect(await screen.findByText('Declined 1; 1 had already been decided.')).toBeInTheDocument();
    expect(sent).toEqual([
      { path: 'bulk', body: { action: 'decline', items: [{ uid: 'bk_1' }, { uid: 'bk_2' }] } },
    ]);
    expect(screen.getByRole('button', { name: 'Approve selected (0)' })).toBeDisabled();
  });

  it('shows the error when the bulk call fails', async () => {
    server.use(
      http.post(`${API}/bookings/approvals`, () =>
        HttpResponse.json(failure('RATE_LIMITED', 'Too many requests'), { status: 429 }),
      ),
    );
    const { user } = renderRoute('/app/bookings?tab=pending');

    await user.click(await screen.findByRole('checkbox', { name: 'Select all' }));
    await user.click(screen.getByRole('button', { name: 'Approve selected (2)' }));

    expect(await screen.findByText(/Too many requests/)).toBeInTheDocument();
  });
});

describe('a group session with a request', () => {
  const session = item(3, {
    title: 'Workshop',
    seats: { limit: 3, taken: 2 },
    pendingCount: 1,
    approvalExpiresAt: null,
  });

  beforeEach(() => {
    current = detail({
      ...session,
      attendees: [
        {
          id: 'att-a',
          name: 'Ann',
          email: 'ann@example.com',
          isGuest: false,
          noShow: false,
          status: 'CONFIRMED',
        },
        {
          id: 'att-b',
          name: 'Bob',
          email: 'bob@example.com',
          isGuest: false,
          noShow: false,
          status: 'PENDING',
        },
      ],
    });
    server.use(
      http.get(`${API}/bookings`, () =>
        HttpResponse.json({
          success: true,
          data: [session],
          meta: { nextCursor: null, counts: { upcoming: 0, past: 0, cancelled: 0, pending: 1 } },
        }),
      ),
      http.post(`${API}/bookings/:uid/attendees/:attendeeId/approve`, ({ params }) => {
        sent.push({ path: `approve/${String(params.uid)}/${String(params.attendeeId)}`, body: {} });
        return HttpResponse.json(ok(current));
      }),
      http.post(
        `${API}/bookings/:uid/attendees/:attendeeId/decline`,
        async ({ request, params }) => {
          sent.push({
            path: `decline/${String(params.uid)}/${String(params.attendeeId)}`,
            body: await request.json(),
          });
          return HttpResponse.json(ok(current));
        },
      ),
    );
  });

  it('is reviewed in the drawer, where one attendee is approved', async () => {
    const { user } = renderRoute('/app/bookings?tab=pending');

    expect(await screen.findByText(/1 waiting/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Select the request/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Review attendees' }));
    const drawer = await screen.findByRole('dialog', { name: 'Workshop' });
    await user.click(within(drawer).getByRole('button', { name: 'Approve Bob' }));

    expect(await screen.findByText('Approved. Bob has been told.')).toBeInTheDocument();
    expect(sent).toEqual([{ path: 'approve/bk_3/att-b', body: {} }]);
  });

  it('declines one attendee with a note', async () => {
    const { user } = renderRoute('/app/bookings?tab=pending&booking=bk_3');
    const drawer = await screen.findByRole('dialog', { name: 'Workshop' });

    await user.click(within(drawer).getByRole('button', { name: 'Decline Bob' }));
    const dialog = await screen.findByRole('alertdialog', { name: /Decline the request from Bob/ });
    await user.type(within(dialog).getByRole('textbox'), 'Session is for staff');
    await user.click(within(dialog).getByRole('button', { name: 'Decline' }));

    expect(await screen.findByText('Declined. They have been told.')).toBeInTheDocument();
    expect(sent).toEqual([
      { path: 'decline/bk_3/att-b', body: { reason: 'Session is for staff' } },
    ]);
  });
});

describe('a request in the drawer, declined or already decided', () => {
  it('declines without a note', async () => {
    const { user } = renderRoute('/app/bookings?tab=pending&booking=bk_1');
    const drawer = await screen.findByRole('dialog', { name: 'Priya 1' });

    await user.click(within(drawer).getByRole('button', { name: 'Decline' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Decline' }));

    expect(await screen.findByText('Declined. They have been told.')).toBeInTheDocument();
    expect(sent).toEqual([{ path: 'decline/bk_1', body: {} }]);
  });

  it('keeps the dialog open with the error when the decline fails', async () => {
    server.use(
      http.post(`${API}/bookings/:uid/decline`, () =>
        HttpResponse.json(failure('CONFLICT', 'This request was already decided'), { status: 409 }),
      ),
    );
    const { user } = renderRoute('/app/bookings?tab=pending&booking=bk_1');
    const drawer = await screen.findByRole('dialog', { name: 'Priya 1' });

    await user.click(within(drawer).getByRole('button', { name: 'Decline' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Decline' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/already decided/);
    await user.click(within(dialog).getByRole('button', { name: 'Keep it waiting' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('says so when an approval fails', async () => {
    server.use(
      http.post(`${API}/bookings/:uid/approve`, () =>
        HttpResponse.json(
          failure('APPROVAL_EXPIRED', 'This request expired before it was answered'),
          {
            status: 410,
          },
        ),
      ),
    );
    const { user } = renderRoute('/app/bookings?tab=pending&booking=bk_1');
    const drawer = await screen.findByRole('dialog', { name: 'Priya 1' });

    await user.click(within(drawer).getByRole('button', { name: 'Approve' }));

    expect(await screen.findByText(/expired before it was answered/)).toBeInTheDocument();
  });
});

describe('the confirm page behind the email buttons /a/:token', () => {
  const view = (overrides: Partial<PublicApprovalView> = {}): PublicApprovalView => ({
    action: 'approve',
    status: 'PENDING',
    title: 'Intro call',
    inviteeName: 'Priya Shah',
    startUtc: '2026-10-09T04:30:00Z',
    endUtc: '2026-10-09T05:00:00Z',
    timeZone: 'Asia/Kolkata',
    expiresAt: '2026-10-08T17:00:00Z',
    ...overrides,
  });

  it('asks first, then approves once', async () => {
    let posts = 0;
    server.use(
      http.get(`${API}/public/approvals/tok-a`, () => HttpResponse.json(ok(view()))),
      http.post(`${API}/public/approvals/tok-a`, () => {
        posts += 1;
        return HttpResponse.json(ok(view({ status: 'CONFIRMED' })));
      }),
    );
    const { user } = renderRoute('/a/tok-a');

    expect(await screen.findByRole('heading', { name: 'Approve Priya Shah?' })).toBeInTheDocument();
    expect(posts).toBe(0);
    await user.click(screen.getByRole('button', { name: 'Approve request' }));

    expect(
      await screen.findByRole('heading', { name: 'This request is approved' }),
    ).toBeInTheDocument();
    expect(posts).toBe(1);
  });

  it('declines with a note', async () => {
    let body: unknown;
    server.use(
      http.get(`${API}/public/approvals/tok-d`, () =>
        HttpResponse.json(ok(view({ action: 'decline' }))),
      ),
      http.post(`${API}/public/approvals/tok-d`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(ok(view({ action: 'decline', status: 'DECLINED' })));
      }),
    );
    const { user } = renderRoute('/a/tok-d');

    await user.type(await screen.findByLabelText(/Note to Priya Shah/), 'Away that week');
    await user.click(screen.getByRole('button', { name: 'Decline request' }));

    expect(
      await screen.findByRole('heading', { name: 'This request was declined' }),
    ).toBeInTheDocument();
    expect(body).toEqual({ reason: 'Away that week' });
  });

  it('says when a link is spent or unknown', async () => {
    server.use(
      http.get(`${API}/public/approvals/old`, () =>
        HttpResponse.json(failure('LINK_INVALID', 'This link is no longer valid'), { status: 410 }),
      ),
    );
    renderRoute('/a/old');

    expect(
      await screen.findByRole('heading', { name: 'This link is no longer valid' }),
    ).toBeInTheDocument();
  });
});
