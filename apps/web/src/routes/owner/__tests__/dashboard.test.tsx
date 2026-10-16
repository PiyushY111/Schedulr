import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { API, eventTypeFixture, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 14, 4, 30) }));

/** DESIGN.md: the day leads; live counts sit in the "At a glance" column. */
const booking = (uid: string, needsAttention: unknown = null) => ({
  uid,
  status: 'CONFIRMED',
  title: 'Intro call',
  eventTypeId: 'et-1',
  startUtc: '2026-10-15T05:00:00Z',
  endUtc: '2026-10-15T05:30:00Z',
  durationMin: 30,
  invitee: { name: 'Sam', email: 'sam@example.com', timeZone: 'Asia/Kolkata' },
  guestCount: 0,
  location: { kind: 'none', label: 'Details', text: null, href: null },
  cancelledAt: null,
  cancelledBy: null,
  emailIssue: null,
  needsAttention,
});

function serve({
  upcoming = [booking('a'), booking('b')],
  more = false,
  attention = [] as ReturnType<typeof booking>[],
} = {}) {
  server.use(
    http.get(`${API}/bookings`, ({ request }) => {
      const review = new URL(request.url).searchParams.get('needsAttention') === 'true';
      return HttpResponse.json({
        ...ok(review ? attention : upcoming),
        meta: { nextCursor: more && !review ? 'c' : null },
      });
    }),
    http.get(`${API}/event-types`, () =>
      HttpResponse.json(
        ok([
          eventTypeFixture({ id: '7d1c2b3a-0000-4000-8000-000000000001', active: true }),
          eventTypeFixture({ id: '7d1c2b3a-0000-4000-8000-000000000002', active: true }),
          eventTypeFixture({ id: '7d1c2b3a-0000-4000-8000-000000000003', active: false }),
        ]),
      ),
    ),
  );
}

/** An "At a glance" row, found by its label. */
const row = async (name: string) => {
  const label = await screen.findByText(name, { selector: 'p' });
  const item = label.closest('li');
  if (item === null) throw new Error(`no row for ${name}`);
  return item;
};

describe('Dashboard', () => {
  it('greets the owner by the time of day and shows this week, live event types and nothing to review', async () => {
    serve();
    renderRoute('/app');

    // 04:30 UTC is 10:00 in Asia/Kolkata.
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Good morning, Jane' }),
    ).toBeVisible();
    await vi.waitFor(async () => {
      expect(await row('Next 7 days')).toHaveTextContent(/Upcoming bookings\s*2/);
    });
    await vi.waitFor(async () => {
      expect(await row('Live event types')).toHaveTextContent('of 3 on your page2');
    });
    expect(await row('Needs attention')).toHaveTextContent('Nothing to review');
  });

  it('shows the public booking page address with a way to open it', async () => {
    serve();
    renderRoute('/app');

    const panel = await screen.findByRole('region', { name: 'Your booking page' });
    expect(panel).toHaveTextContent(`${window.location.host}/jane`);
    expect(within(panel).getByRole('link', { name: /View page/ })).toHaveAttribute('href', '/jane');
  });

  it('says there are more when the week has another page of bookings', async () => {
    serve({ more: true });
    renderRoute('/app');

    await vi.waitFor(async () => {
      expect(await row('Next 7 days')).toHaveTextContent('2+');
    });
  });

  it('links to the bookings that need a decision', async () => {
    serve({ attention: [booking('c', { kind: 'MOVED', at: '2026-10-14T03:00:00Z' })] });
    renderRoute('/app');

    const review = await within(await row('Needs attention')).findByRole('link', {
      name: 'Review',
    });
    expect(review).toHaveAttribute('href', '/app/bookings?needsAttention=true');
  });

  it('copies the public booking page link', async () => {
    serve();
    // user-event installs a working clipboard; read back what was written.
    const { user } = renderRoute('/app');

    await user.click(await screen.findByRole('button', { name: 'Copy booking link' }));

    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/jane`);
  });
});
