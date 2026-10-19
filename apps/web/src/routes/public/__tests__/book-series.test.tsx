import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BookingConfirmation, PublicEventPage, SeriesPreview } from '@scheduler/shared';

import { API, failure, ok, publicEventFixture } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 13 M5: "Repeat weekly × N" on the booking form, with a preview of each date. */
vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 7, 12) }));

const SLOT = '2026-10-09T05:00:00Z';
const BOOK = `/jane/intro/book?slot=${SLOT}&tz=Asia/Kolkata&duration=30&fmt=24`;
const WEEKS = ['2026-10-09', '2026-10-16', '2026-10-23'];
const RECURRING: Partial<PublicEventPage['event']> = {
  recurring: { enabled: true, allowedFreqs: ['WEEKLY', 'BIWEEKLY'], maxCount: 6 },
};

const preview = (busy: number | null): SeriesPreview => ({
  zone: 'UTC',
  bookable: busy === null,
  occurrences: WEEKS.map((date, index) => ({
    index,
    startUtc: `${date}T05:00:00Z`,
    endUtc: `${date}T05:30:00Z`,
    shifted: false,
    available: index !== busy,
    reason: index === busy ? 'taken' : null,
  })),
});

const confirmation: BookingConfirmation = {
  uid: 'bk_series',
  status: 'CONFIRMED',
  startUtc: SLOT,
  endUtc: '2026-10-09T05:30:00Z',
  timeZone: 'Asia/Kolkata',
  title: 'Intro call with Jane Doe',
  location: { kind: 'google_meet', label: 'Google Meet', text: '', href: null },
  manageUrl: 'http://localhost:5173/manage/tok_manage',
  icsUrl: null,
  redirectUrl: null,
  series: {
    freq: 'WEEKLY',
    occurrences: WEEKS.map((date) => ({
      startUtc: `${date}T05:00:00Z`,
      endUtc: `${date}T05:30:00Z`,
    })),
  },
};

let previews: Record<string, unknown>[] = [];
let bookings: Record<string, unknown>[] = [];

function serve(
  { busy = null, respond }: { busy?: number | null; respond?: () => Response } = {},
  page = publicEventFixture(RECURRING),
) {
  previews = [];
  bookings = [];
  server.use(
    http.get(`${API}/public/jane/intro`, () => HttpResponse.json(ok(page))),
    http.post(`${API}/public/series/jane/intro/preview`, async ({ request }) => {
      previews.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json(ok(preview(busy)));
    }),
    http.post(`${API}/public/bookings/jane/intro`, async ({ request }) => {
      bookings.push((await request.json()) as Record<string, unknown>);
      return respond?.() ?? HttpResponse.json(ok(confirmation), { status: 201 });
    }),
  );
}

async function fillRequired(user: ReturnType<typeof renderRoute>['user']) {
  await user.type(await screen.findByLabelText('Name'), 'Ann Lee');
  await user.type(screen.getByLabelText('Email'), 'ann@example.com');
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe('booking a series', () => {
  it('offers no repeat when the event does not', async () => {
    serve({}, publicEventFixture());

    renderRoute(BOOK);

    await screen.findByLabelText('Name');
    expect(screen.queryByLabelText('How often')).not.toBeInTheDocument();
  });

  it('previews each date and books them all at once', async () => {
    serve();
    const { user, router } = renderRoute(BOOK);
    await fillRequired(user);

    await user.selectOptions(screen.getByLabelText('How often'), 'WEEKLY');
    await user.selectOptions(screen.getByLabelText('Number of meetings'), '3');
    const dates = await screen.findByRole('list', { name: 'Dates in this series' });
    await waitFor(() => {
      expect(within(dates).getAllByRole('listitem')).toHaveLength(3);
    });
    expect(previews.at(-1)).toEqual({
      startUtc: SLOT,
      durationMin: 30,
      timeZone: 'Asia/Kolkata',
      recurrence: { freq: 'WEEKLY', count: 3 },
    });
    await user.click(screen.getByRole('button', { name: 'Book 3 meetings' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/booking/bk_series/confirmed');
    });
    expect(bookings[0]?.recurrence).toEqual({ freq: 'WEEKLY', count: 3 });
    const listed = await screen.findByRole('list', { name: 'Every date of this series' });
    expect(within(listed).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText(/Weekly, 3 meetings/)).toBeInTheDocument();
  });

  it('marks a date that is not free and will not book the series', async () => {
    serve({ busy: 1 });
    const { user } = renderRoute(BOOK);
    await fillRequired(user);

    await user.selectOptions(screen.getByLabelText('How often'), 'WEEKLY');

    expect(await screen.findByText(/— Not free/)).toBeInTheDocument();
    expect(screen.getByText(/Some dates are not free/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Book \d meetings$/ })).toBeDisabled();
  });

  it('says which dates refused when booking finds one taken meanwhile', async () => {
    serve({
      respond: () =>
        HttpResponse.json(
          failure('SERIES_CONFLICT', 'Some dates are not free', {
            conflicts: [{ index: 1, startUtc: '2026-10-16T05:00:00Z', reason: 'taken' }],
          }),
          { status: 409 },
        ),
    });
    const { user } = renderRoute(BOOK);
    await fillRequired(user);
    await user.selectOptions(screen.getByLabelText('How often'), 'WEEKLY');
    await screen.findByRole('list', { name: 'Dates in this series' });

    await user.click(screen.getByRole('button', { name: /^Book \d meetings$/ }));

    expect(
      await screen.findByText(/Nothing was booked: Friday, October 16, 2026 is no longer free/),
    ).toBeInTheDocument();
  });

  it('books a single meeting again once repeat is switched off', async () => {
    serve();
    const { user } = renderRoute(BOOK);
    await fillRequired(user);
    await user.selectOptions(screen.getByLabelText('How often'), 'WEEKLY');

    await user.selectOptions(screen.getByLabelText('How often'), 'NONE');
    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(bookings).toHaveLength(1);
    });
    expect(bookings[0]).not.toHaveProperty('recurrence');
  });
});
