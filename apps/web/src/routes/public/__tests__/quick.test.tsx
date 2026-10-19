import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { BookingConfirmation, PublicSnippetPage, SnippetSlotStatus } from '@scheduler/shared';

import { API, failure, ok, publicEventFixture } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 14, 6) }));

/** Phase 11 M6: `/q/:token` is one time from a shared-availability email. */

const TOKEN = 'eyJ2IjoxfQ.' + 'S'.repeat(43);
const SLOT = '2026-10-15T04:30:00Z';
const ALTERNATIVE = '2026-10-16T05:30:00Z';

const snippetPage = (
  status: SnippetSlotStatus = 'available',
  alternatives = status === 'available'
    ? []
    : [{ startUtc: ALTERNATIVE, endUtc: '2026-10-16T06:00:00Z' }],
): PublicSnippetPage => ({
  ...publicEventFixture(),
  snippet: {
    slot: { index: 0, startUtc: SLOT, endUtc: '2026-10-15T05:00:00Z', durationMin: 30 },
    timeZone: 'Asia/Kolkata',
    status,
    alternatives,
    eventUrl: 'http://localhost:5173/jane/intro',
  },
});

const confirmation: BookingConfirmation = {
  uid: 'bk_snip1',
  status: 'CONFIRMED',
  startUtc: SLOT,
  endUtc: '2026-10-15T05:00:00Z',
  timeZone: 'Asia/Kolkata',
  title: 'Intro call with Jane Doe',
  location: { kind: 'none', label: 'Details', text: 'The host will share details', href: null },
  manageUrl: 'http://localhost:5173/manage/tok_manage',
  icsUrl: null,
  redirectUrl: null,
};

let bookings: Record<string, unknown>[] = [];
let pageRequests = 0;

function serve(page: () => Response = () => HttpResponse.json(ok(snippetPage()))) {
  bookings = [];
  pageRequests = 0;
  server.use(
    http.get(`${API}/public/q/:token`, () => {
      pageRequests += 1;
      return page();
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

describe('snippet link page /q/:token', () => {
  it('shows the chosen time and a prefilled confirm step', async () => {
    renderRoute(`/q/${TOKEN}?tz=Asia/Kolkata&name=Ann%20Lee&email=ann%40example.com`);

    const summary = await screen.findByRole('region', { name: 'Your booking' });
    expect(within(summary).getByRole('heading', { name: 'Intro call' })).toBeInTheDocument();
    expect(within(summary).getByText(/Thursday|Thu/)).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('Ann Lee');
    expect(screen.getByLabelText('Email')).toHaveValue('ann@example.com');
    expect(screen.getByRole('combobox', { name: 'Time zone' })).toBeInTheDocument();
  });

  it('books the signed time with the token in the body', async () => {
    const { user, router } = renderRoute(`/q/${TOKEN}`);

    await user.type(await screen.findByLabelText('Name'), 'Ann Lee');
    await user.type(screen.getByLabelText('Email'), 'ann@example.com');
    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/booking/bk_snip1/confirmed');
    });
    expect(bookings[0]).toMatchObject({
      shareSnippetToken: TOKEN,
      startUtc: SLOT,
      durationMin: 30,
    });
    expect(bookings[0]).not.toHaveProperty('singleUseToken');
  });

  it('says so when another link of the email booked first', async () => {
    server.use(
      http.post(`${API}/public/bookings`, () =>
        HttpResponse.json(failure('LINK_USED', 'A time from this email was already booked'), {
          status: 410,
        }),
      ),
    );
    const { user } = renderRoute(`/q/${TOKEN}`);

    await user.type(await screen.findByLabelText('Name'), 'Ann Lee');
    await user.type(screen.getByLabelText('Email'), 'ann@example.com');
    await user.click(screen.getByRole('button', { name: 'Book' }));

    expect(
      await screen.findByText('A time from this email was already booked.'),
    ).toBeInTheDocument();
  });

  it.each([
    ['used', 'A time from this email was already booked. Pick another time.'],
    ['taken', 'This time was just taken. Pick another time.'],
    ['past', 'This time has passed. Pick another time.'],
    ['revoked', 'These times are no longer on offer. Pick another time.'],
  ] as const)('falls back to other times when the time is %s', async (status, heading) => {
    serve(() => HttpResponse.json(ok(snippetPage(status))));
    renderRoute(`/q/${TOKEN}?tz=Asia/Kolkata`);

    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
    const others = screen.getByRole('list', { name: 'Other times' });
    const link = within(others).getByRole('link');
    expect(link.getAttribute('href')).toContain('/jane/intro/book?');
    expect(link.getAttribute('href')).toContain(`slot=${encodeURIComponent(ALTERNATIVE)}`);
    expect(screen.getByRole('link', { name: 'See all times' })).toHaveAttribute(
      'href',
      '/jane/intro',
    );
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
  });

  it('shows "no longer valid" with the event page for an expired link', async () => {
    serve(() =>
      HttpResponse.json(
        failure('SNIPPET_INVALID', 'This link is no longer valid', {
          eventUrl: 'http://localhost:5173/jane/intro',
        }),
        { status: 410 },
      ),
    );
    renderRoute(`/q/${TOKEN}`);

    expect(
      await screen.findByRole('heading', { name: 'This link is no longer valid.' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See available times' })).toHaveAttribute(
      'href',
      'http://localhost:5173/jane/intro',
    );
  });

  it('shows "no longer valid" without a link for a tampered one', async () => {
    serve(() =>
      HttpResponse.json(failure('SNIPPET_INVALID', 'This link is no longer valid'), {
        status: 410,
      }),
    );
    renderRoute(`/q/${TOKEN}`);

    expect(await screen.findByText(/Ask the person who sent it/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See available times' })).not.toBeInTheDocument();
  });

  it('never offers a link to a non-http event URL', async () => {
    serve(() =>
      HttpResponse.json(
        failure('SNIPPET_INVALID', 'This link is no longer valid', {
          eventUrl: 'javascript:alert(1)',
        }),
        { status: 410 },
      ),
    );
    renderRoute(`/q/${TOKEN}`);

    expect(await screen.findByText(/Ask the person who sent it/)).toBeInTheDocument();
  });

  it('asks search engines not to index it and loads the page once', async () => {
    renderRoute(`/q/${TOKEN}`);
    await screen.findByLabelText('Name');

    expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex, nofollow',
    );
    expect(pageRequests).toBe(1);
  });

  it('has no axe violations', async () => {
    const { container } = renderRoute(`/q/${TOKEN}?tz=Asia/Kolkata`);
    await screen.findByLabelText('Name');

    expect((await axe(container)).violations).toEqual([]);
  });
});
