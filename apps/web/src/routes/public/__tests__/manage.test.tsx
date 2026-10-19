import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { BookingConfirmation, ManageView } from '@scheduler/shared';

import { API, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 7, 12) }));

const TOKEN = 'tok_manage_1234567890';

const view = (overrides: Partial<ManageView> = {}): ManageView => ({
  uid: 'bk_abc123',
  status: 'CONFIRMED',
  title: 'Intro call with Jane Doe',
  startUtc: '2026-10-09T05:00:00Z',
  endUtc: '2026-10-09T05:30:00Z',
  timeZone: 'Asia/Kolkata',
  durationMin: 30,
  durations: [30],
  hostName: 'Jane Doe',
  username: 'jane',
  eventSlug: 'intro',
  bookAgainPath: '/jane/intro',
  location: { kind: 'google_meet', label: 'Google Meet', text: 'Google Meet', href: null },
  cancelReason: null,
  canReschedule: true,
  canCancel: true,
  rescheduleBlockedBy: null,
  cancelBlockedBy: null,
  series: null,
  ...overrides,
});

const rescheduled: BookingConfirmation = {
  uid: 'bk_new456',
  status: 'CONFIRMED',
  startUtc: '2026-10-12T13:00:00Z',
  endUtc: '2026-10-12T13:30:00Z',
  timeZone: 'Asia/Kolkata',
  title: 'Intro call with Jane Doe',
  location: { kind: 'google_meet', label: 'Google Meet', text: 'Google Meet', href: null },
  manageUrl: 'http://localhost:5173/manage/tok_new',
  icsUrl: null,
  redirectUrl: null,
};

let posts: { path: string; body: unknown; key: string | null }[] = [];

function serve(current: ManageView = view()) {
  posts = [];
  server.use(
    http.get(`${API}/public/manage/${TOKEN}`, () => HttpResponse.json(ok(current))),
    http.post(`${API}/public/manage/${TOKEN}/:action`, async ({ request, params }) => {
      const body: unknown = await request.json();
      posts.push({
        path: String(params.action),
        body,
        key: request.headers.get('Idempotency-Key'),
      });
      if (params.action === 'cancel') {
        const { reason } = body as { reason?: string };
        return HttpResponse.json(
          ok({
            ...current,
            status: 'CANCELLED',
            cancelReason: reason ?? null,
            canCancel: false,
            canReschedule: false,
          }),
        );
      }
      return HttpResponse.json(ok(rescheduled), { status: 201 });
    }),
    // Phase 11: reschedule slots come through the manage token (hidden events have no slug).
    http.get(`${API}/public/manage/${TOKEN}/slots`, ({ request }) => {
      const query = new URL(request.url).searchParams;
      return HttpResponse.json(
        ok({
          timeZone: query.get('tz'),
          duration: 30,
          days:
            query.get('from') === '2026-10-01'
              ? [
                  {
                    date: '2026-10-12',
                    slots: [{ start: '2026-10-12T13:00:00Z', end: '2026-10-12T13:30:00Z' }],
                  },
                ]
              : [],
        }),
      );
    }),
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  serve();
});

describe('manage page /manage/:token', () => {
  it('shows the booking and keeps the token out of Referer headers', async () => {
    renderRoute(`/manage/${TOKEN}`);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Intro call with Jane Doe' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Jane Doe')).toBeInTheDocument();
    expect(screen.getByText(/Friday, October 9, 2026, 10:30 AM – 11:00 AM/)).toBeInTheDocument();
    expect(screen.getByText('Google Meet')).toBeInTheDocument();
    await waitFor(() => {
      expect(document.querySelector('meta[name="referrer"]')).toHaveAttribute(
        'content',
        'no-referrer',
      );
    });
  });

  it('says so when the link is not valid', async () => {
    server.use(
      http.get(`${API}/public/manage/nope`, () =>
        HttpResponse.json(failure('NOT_FOUND', 'Not found'), { status: 404 }),
      ),
    );
    renderRoute('/manage/nope');

    expect(
      await screen.findByRole('heading', { name: 'This link is not valid' }),
    ).toBeInTheDocument();
  });

  it('disables what the policy forbids and says why', async () => {
    serve(
      view({
        canReschedule: false,
        rescheduleBlockedBy: 'max_reschedules',
        canCancel: false,
        cancelBlockedBy: 'notice',
      }),
    );
    renderRoute(`/manage/${TOKEN}`);

    const reschedule = await screen.findByRole('button', { name: 'Reschedule' });
    expect(reschedule).toBeDisabled();
    expect(reschedule).toHaveAccessibleDescription(
      'This booking cannot be rescheduled again. Please contact the host.',
    );
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveAccessibleDescription(
      'It is too close to the start time to change this online. Please contact the host.',
    );
  });

  it('cancels with an optional reason', async () => {
    const { user } = renderRoute(`/manage/${TOKEN}`);

    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Cancel this booking?' });
    await user.type(within(dialog).getByLabelText(/Reason/), 'Something came up');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel booking' }));

    expect(await screen.findByText('This booking is cancelled.')).toBeInTheDocument();
    expect(screen.getByText('Reason: Something came up')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Book a new time' })).toHaveAttribute(
      'href',
      '/jane/intro',
    );
    expect(posts).toEqual([{ path: 'cancel', body: { reason: 'Something came up' }, key: null }]);
  });

  it('offers no "Book a new time" for a booking made through a private link', async () => {
    serve(
      view({ status: 'CANCELLED', canCancel: false, canReschedule: false, bookAgainPath: null }),
    );
    renderRoute(`/manage/${TOKEN}`);

    expect(await screen.findByText('This booking is cancelled.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Book a new time' })).not.toBeInTheDocument();
  });

  it('reschedules with the booking calendar and replaces the old link in history', async () => {
    const { user, router } = renderRoute(`/manage/${TOKEN}`);

    await user.click(await screen.findByRole('button', { name: 'Reschedule' }));
    await user.click(
      await screen.findByRole('button', { name: /^Monday, October 12, 2026, 1 time/ }),
    );
    await user.click(await screen.findByRole('button', { name: '6:30 PM' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(
      await screen.findByRole('heading', { name: 'Your booking was rescheduled' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/booking/bk_new456/confirmed');
    expect(router.state.historyAction).toBe('REPLACE');
    expect(posts).toEqual([
      {
        path: 'reschedule',
        body: { startUtc: '2026-10-12T13:00:00Z', timeZone: 'Asia/Kolkata', durationMin: 30 },
        key: expect.stringMatching(/^[0-9a-f-]{36}$/),
      },
    ]);
  });

  it('has no axe violations', async () => {
    const { container } = renderRoute(`/manage/${TOKEN}`);
    await screen.findByRole('button', { name: 'Reschedule' });

    expect((await axe(container)).violations).toEqual([]);
  });
});
