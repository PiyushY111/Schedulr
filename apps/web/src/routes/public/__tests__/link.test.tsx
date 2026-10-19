import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { BookingConfirmation, PublicLinkPage } from '@scheduler/shared';

import { API, failure, ok, publicEventFixture } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 7, 12) }));

/** Phase 11 M2: `/l/:token` is the booking page in link mode. */

const TOKEN = 'A'.repeat(43);
const SLOT = '2026-10-09T05:00:00Z';

const linkPage = (label: string | null = 'Priya'): PublicLinkPage => ({
  ...publicEventFixture(),
  link: { label, dateFrom: '2026-10-09', dateTo: '2026-10-12', expiresAt: null },
});

const confirmation: BookingConfirmation = {
  uid: 'bk_link1',
  status: 'CONFIRMED',
  startUtc: SLOT,
  endUtc: '2026-10-09T05:30:00Z',
  timeZone: 'Asia/Kolkata',
  title: 'Intro call with Jane Doe',
  location: { kind: 'none', label: 'Details', text: 'The host will share details', href: null },
  manageUrl: 'http://localhost:5173/manage/tok_manage',
  icsUrl: null,
  redirectUrl: null,
};

let slotPaths: string[] = [];
let holdRequests = 0;
let bookings: Record<string, unknown>[] = [];

function serve(page: () => Response = () => HttpResponse.json(ok(linkPage()))) {
  slotPaths = [];
  holdRequests = 0;
  bookings = [];
  server.use(
    http.get(`${API}/public/links/:token`, page),
    http.get(`${API}/public/links/:token/slots`, ({ request }) => {
      const url = new URL(request.url);
      slotPaths.push(url.pathname);
      const days =
        url.searchParams.get('from') === '2026-10-01'
          ? [{ date: '2026-10-09', slots: [{ start: SLOT, end: '2026-10-09T05:30:00Z' }] }]
          : [];
      return HttpResponse.json(ok({ timeZone: url.searchParams.get('tz'), duration: 30, days }));
    }),
    http.post(`${API}/public/holds`, () => {
      holdRequests += 1;
      return HttpResponse.json(ok({ holdId: 'h', expiresAt: '2026-10-07T12:10:00Z' }), {
        status: 201,
      });
    }),
    http.post(`${API}/public/bookings`, async ({ request }) => {
      bookings.push((await request.json()) as Record<string, unknown>);
      return HttpResponse.json(ok(confirmation), { status: 201 });
    }),
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  serve();
});

describe('single-use link page /l/:token', () => {
  it('shows the event as a private link, with slots from the link', async () => {
    renderRoute(`/l/${TOKEN}?tz=Asia/Kolkata&fmt=24`);

    expect(await screen.findByText('Private link for Priya')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Intro call/ })).toBeInTheDocument();
    await waitFor(() => {
      expect(slotPaths).toContain(`/api/v1/public/links/${TOKEN}/slots`);
    });
  });

  it('asks search engines not to index it', async () => {
    renderRoute(`/l/${TOKEN}`);
    await screen.findByText('Private link for Priya');

    expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex, nofollow',
    );
  });

  it('goes to the form without a soft hold (a single-use link has one visitor)', async () => {
    const { user, router } = renderRoute(`/l/${TOKEN}?tz=Asia/Kolkata&date=2026-10-09&fmt=24`);

    await user.click(await screen.findByRole('button', { name: '10:30' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/l/${TOKEN}/book`);
    });
    expect(new URLSearchParams(router.state.location.search).get('slot')).toBe(SLOT);
    expect(holdRequests).toBe(0);
  });

  it('books through the link with the token in the body', async () => {
    const { user, router } = renderRoute(
      `/l/${TOKEN}/book?slot=${SLOT}&tz=Asia/Kolkata&duration=30&fmt=24`,
    );

    await user.type(await screen.findByLabelText('Name'), 'Ann Lee');
    await user.type(screen.getByLabelText('Email'), 'ann@example.com');
    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/booking/bk_link1/confirmed');
    });
    expect(bookings[0]).toMatchObject({ singleUseToken: TOKEN, startUtc: SLOT, durationMin: 30 });
  });

  it('says the link was used when the booking loses the race', async () => {
    server.use(
      http.post(`${API}/public/bookings`, () =>
        HttpResponse.json(failure('LINK_USED', 'This link has already been used'), {
          status: 410,
        }),
      ),
    );
    const { user } = renderRoute(`/l/${TOKEN}/book?slot=${SLOT}&tz=Asia/Kolkata&duration=30`);

    await user.type(await screen.findByLabelText('Name'), 'Ann Lee');
    await user.type(screen.getByLabelText('Email'), 'ann@example.com');
    await user.click(screen.getByRole('button', { name: 'Book' }));

    expect(await screen.findByText('This link has already been used.')).toBeInTheDocument();
  });

  it.each([
    ['LINK_USED', 'This link has already been used'],
    ['LINK_EXPIRED', 'This link has expired'],
    ['LINK_REVOKED', 'This link is no longer valid'],
  ])('shows a dedicated page for %s', async (code, message) => {
    serve(() => HttpResponse.json(failure(code, message), { status: 410 }));
    renderRoute(`/l/${TOKEN}`);

    expect(await screen.findByRole('heading', { name: `${message}.` })).toBeInTheDocument();
    expect(screen.getByText(/Ask the person who sent it/)).toBeInTheDocument();
  });

  it('is a 404 for an unknown link', async () => {
    serve(() =>
      HttpResponse.json(failure('NOT_FOUND', 'This link does not exist'), { status: 404 }),
    );
    renderRoute(`/l/${TOKEN}`);

    expect(await screen.findByText('We can’t find that page')).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = renderRoute(`/l/${TOKEN}?tz=Asia/Kolkata&fmt=24`);
    await screen.findByText('Private link for Priya');

    expect((await axe(container)).violations).toEqual([]);
  });
});
