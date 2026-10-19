import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BookingConfirmation, WaitlistOfferView } from '@scheduler/shared';

import { API, failure, ok, publicEventFixture } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 13 M6: waiting for a full time, claiming an offer, and leaving. */
const clock = vi.hoisted(() => ({ at: Date.parse('2026-10-07T12:00:00Z') }));
vi.mock('../../../lib/clock.ts', () => ({ now: () => clock.at }));

const TEN = '2026-10-09T05:00:00Z';
const TOKEN = 'claim_token_1234567890';
const LEAVE = 'leave_token_1234567890';

const page = publicEventFixture({ waitlist: true });

const offerView = (overrides: Partial<WaitlistOfferView> = {}): WaitlistOfferView => ({
  status: 'OFFERED',
  expiresAt: '2026-10-07T12:30:00Z',
  slot: { startUtc: TEN, endUtc: '2026-10-09T05:30:00Z' },
  target: { type: 'SLOT', startUtc: TEN, endUtc: '2026-10-09T05:30:00Z' },
  name: 'Sam Lee',
  email: 'sam@example.com',
  timeZone: 'Asia/Kolkata',
  durationMin: 30,
  username: 'jane',
  eventSlug: 'intro',
  ...overrides,
});

const confirmation: BookingConfirmation = {
  uid: 'bk_claimed',
  status: 'CONFIRMED',
  startUtc: TEN,
  endUtc: '2026-10-09T05:30:00Z',
  timeZone: 'Asia/Kolkata',
  title: 'Intro call with Jane Doe',
  location: { kind: 'google_meet', label: 'Google Meet', text: '', href: null },
  manageUrl: null,
  icsUrl: null,
  redirectUrl: null,
};

let posted: { path: string; body: unknown }[] = [];

beforeEach(() => {
  clock.at = Date.parse('2026-10-07T12:00:00Z');
  posted = [];
  window.sessionStorage.clear();
  server.use(
    http.get(`${API}/public/jane/intro`, () => HttpResponse.json(ok(page))),
    http.get(`${API}/public/jane/intro/slots`, () =>
      HttpResponse.json(
        ok({
          timeZone: 'Asia/Kolkata',
          duration: 30,
          days: [
            {
              date: '2026-10-12',
              slots: [{ start: '2026-10-12T05:00:00Z', end: '2026-10-12T05:30:00Z' }],
            },
          ],
          full: [{ date: '2026-10-09', slots: [{ start: TEN, end: '2026-10-09T05:30:00Z' }] }],
        }),
      ),
    ),
    http.post(`${API}/public/waitlist/jane/intro`, async ({ request }) => {
      posted.push({ path: 'join', body: await request.json() });
      return HttpResponse.json(
        ok({
          position: 2,
          ahead: 1,
          target: { type: 'SLOT', startUtc: TEN, endUtc: '2026-10-09T05:30:00Z' },
        }),
        { status: 201 },
      );
    }),
    http.get(`${API}/public/w/${TOKEN}`, () => HttpResponse.json(ok(offerView()))),
    http.post(`${API}/public/bookings`, async ({ request }) => {
      posted.push({ path: 'claim', body: await request.json() });
      return HttpResponse.json(ok(confirmation), { status: 201 });
    }),
    http.get(`${API}/public/waitlist/leave/${LEAVE}`, () =>
      HttpResponse.json(
        ok({
          status: 'WAITING',
          title: 'Intro call',
          hostName: 'Jane Doe',
          target: { type: 'DAY', date: '2026-10-09' },
          timeZone: 'Asia/Kolkata',
        }),
      ),
    ),
    http.post(`${API}/public/waitlist/leave/${LEAVE}`, () =>
      HttpResponse.json(
        ok({
          status: 'LEFT',
          title: 'Intro call',
          hostName: 'Jane Doe',
          target: { type: 'DAY', date: '2026-10-09' },
          timeZone: 'Asia/Kolkata',
        }),
      ),
    ),
  );
});

describe('waiting for a full time', () => {
  it('offers a fully booked day’s times as waitlists and joins one', async () => {
    const { user, router } = renderRoute('/jane/intro?tz=Asia/Kolkata&fmt=24');

    await user.click(
      await screen.findByRole('button', { name: /October 9, 2026, fully booked, waitlist open/ }),
    );
    const section = await screen.findByRole('region', { name: 'This day is fully booked' });
    await user.click(within(section).getByRole('button', { name: 'Join the waitlist for 10:30' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/jane/intro/waitlist');
    });
    await user.type(await screen.findByLabelText('Name'), 'Sam Lee');
    await user.type(screen.getByLabelText('Email'), 'sam@example.com');
    await user.click(screen.getByRole('button', { name: 'Join the waitlist' }));

    expect(
      await screen.findByText(/You are number 2: 1 person is ahead of you/),
    ).toBeInTheDocument();
    expect(posted[0]?.body).toEqual({
      target: { type: 'SLOT', startUtc: TEN },
      durationMin: 30,
      timeZone: 'Asia/Kolkata',
      name: 'Sam Lee',
      email: 'sam@example.com',
    });
  });

  it('waits for the whole day', async () => {
    const { user } = renderRoute('/jane/intro?tz=Asia/Kolkata&date=2026-10-09');

    await user.click(await screen.findByRole('button', { name: 'Wait for any time this day' }));
    await user.type(await screen.findByLabelText('Name'), 'Sam Lee');
    await user.type(screen.getByLabelText('Email'), 'sam@example.com');
    await user.click(screen.getByRole('button', { name: 'Join the waitlist' }));

    await waitFor(() => {
      expect(posted[0]?.body).toMatchObject({ target: { type: 'DAY', date: '2026-10-09' } });
    });
  });

  it('shows no waitlist for an event without one', async () => {
    server.use(
      http.get(`${API}/public/jane/intro`, () => HttpResponse.json(ok(publicEventFixture()))),
    );
    renderRoute('/jane/intro?tz=Asia/Kolkata&date=2026-10-12');

    await screen.findByRole('button', { name: /10:30|10:30 AM/ });
    expect(
      screen.queryByRole('region', { name: /fully booked|Full times/ }),
    ).not.toBeInTheDocument();
  });
});

describe('claiming an offer /w/:token', () => {
  it('shows the held time and its countdown, and books it with the claim token', async () => {
    const { user, router } = renderRoute(`/w/${TOKEN}`);

    expect(await screen.findByRole('heading', { name: 'A time opened up' })).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent('30:00');
    expect(await screen.findByLabelText('Name')).toHaveValue('Sam Lee');
    expect(screen.getByLabelText('Email')).toHaveValue('sam@example.com');
    await user.click(screen.getByRole('button', { name: 'Book' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/booking/bk_claimed/confirmed');
    });
    expect(posted[0]?.body).toMatchObject({ waitlistToken: TOKEN, startUtc: TEN, durationMin: 30 });
  });

  it('says so once the offer ran out', async () => {
    server.use(
      http.get(`${API}/public/w/${TOKEN}`, () =>
        HttpResponse.json(ok(offerView({ status: 'EXPIRED' }))),
      ),
    );

    renderRoute(`/w/${TOKEN}`);

    expect(
      await screen.findByRole('heading', { name: 'This offer has run out' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See other times' })).toHaveAttribute(
      'href',
      '/jane/intro',
    );
  });

  it('explains a claim refused after the window', async () => {
    server.use(
      http.post(`${API}/public/bookings`, () =>
        HttpResponse.json(failure('OFFER_EXPIRED', 'This offer has ended'), { status: 410 }),
      ),
    );
    const { user } = renderRoute(`/w/${TOKEN}`);

    await user.click(await screen.findByRole('button', { name: 'Book' }));

    expect(await screen.findByText(/This offer has ended/)).toBeInTheDocument();
  });
});

describe('leaving /waitlist/leave/:token', () => {
  it('asks first, then leaves', async () => {
    const { user } = renderRoute(`/waitlist/leave/${LEAVE}`);

    await user.click(await screen.findByRole('button', { name: 'Leave the waitlist' }));

    expect(
      await screen.findByRole('heading', { name: 'You are not on this waitlist' }),
    ).toBeInTheDocument();
  });
});
