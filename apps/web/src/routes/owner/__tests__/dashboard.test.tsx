import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { API, eventTypeFixture, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

vi.mock('../../../lib/clock.ts', () => ({ now: () => Date.UTC(2026, 9, 14, 4, 30) }));

/** UI revamp: live numbers in DevClub UI bento tiles instead of placeholders. */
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

const tile = (name: string) => screen.findByRole('region', { name });
/** The counter's screen-reader text (its digit wheels are hidden from assistive tech). */
const spoken = (region: HTMLElement) => region.querySelector('.sr-only')?.textContent;

describe('Dashboard', () => {
  it('greets the owner and shows this week, live event types and nothing to review', async () => {
    serve();
    renderRoute('/app');

    expect(await screen.findByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    expect(await screen.findByText(/Jane/)).toBeVisible();
    await vi.waitFor(async () => {
      expect(spoken(await tile('Next 7 days'))).toBe('2');
    });
    const live = await tile('Live event types');
    await vi.waitFor(() => {
      expect(spoken(live)).toBe('2');
    });
    expect(live).toHaveTextContent('of 3');
    expect(await tile('Needs attention')).toHaveTextContent('Nothing to review');
  });

  it('says there are more when the week has another page of bookings', async () => {
    serve({ more: true });
    renderRoute('/app');

    await vi.waitFor(async () => {
      expect(await tile('Next 7 days')).toHaveTextContent('+');
    });
  });

  it('links to the bookings that need a decision', async () => {
    serve({ attention: [booking('c', { kind: 'MOVED', at: '2026-10-14T03:00:00Z' })] });
    renderRoute('/app');

    const review = await within(await tile('Needs attention')).findByRole('link', {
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
