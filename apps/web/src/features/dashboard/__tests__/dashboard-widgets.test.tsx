import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';

import type { CalendarToday } from '@scheduler/shared';

import { API, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** The meeting starts at 10:00 UTC; the clock is moved by the tests. */
const START = Date.UTC(2026, 9, 6, 10);
const clock = vi.hoisted(() => ({ at: 0 }));
vi.mock('../../../lib/clock.ts', () => ({ now: () => clock.at }));

const TODAY: CalendarToday = {
  date: '2026-10-06',
  timeZone: 'Asia/Kolkata',
  pausedAt: null,
  items: [],
  nextMeeting: {
    kind: 'booking',
    id: 'bk_next',
    startUtc: '2026-10-06T10:00:00Z',
    endUtc: '2026-10-06T10:30:00Z',
    title: 'Intro call · Asha Rao',
    status: 'CONFIRMED',
    eventTypeColor: '#2563eb',
    meetingUrl: 'https://meet.google.com/abc-defg-hij',
    location: { kind: 'google_meet', label: 'Google Meet', text: '', href: null },
    needsAttention: null,
    joinable: false,
  },
};

function serve(today: CalendarToday = TODAY) {
  const pauses: string[] = [];
  server.use(
    http.get(`${API}/calendar/today`, () => HttpResponse.json(ok(today))),
    http.post(`${API}/calendar/quick/pause`, () => {
      pauses.push('pause');
      return HttpResponse.json(ok({ pausedAt: '2026-10-06T09:00:00Z' }));
    }),
    http.delete(`${API}/calendar/quick/pause`, () => {
      pauses.push('resume');
      return HttpResponse.json(ok({ pausedAt: null }));
    }),
  );
  return pauses;
}

describe('today widget', () => {
  it('keeps Join disabled until 10 minutes before the start', async () => {
    // 10 min 2 s before: not yet.
    clock.at = START - 10 * 60_000 - 2_000;
    serve();
    renderRoute('/app');

    const join = await screen.findByRole('button', { name: /Join/ });
    expect(join).toBeDisabled();
    expect(screen.getByText('In 11 min')).toBeInTheDocument();
    expect(screen.getByText('Opens 10 minutes before')).toBeInTheDocument();

    // The countdown ticks every second: two seconds later the link opens.
    clock.at = START - 10 * 60_000;
    const link = await screen.findByRole('link', { name: /Join/ }, { timeout: 3_000 });
    expect(link).toHaveAttribute('href', 'https://meet.google.com/abc-defg-hij');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('has no axe violations', async () => {
    clock.at = START - 60 * 60_000;
    serve();
    const { container } = renderRoute('/app');
    await screen.findByText('Intro call · Asha Rao');

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('quick toggles', () => {
  it('asks before pausing, pauses, and can undo from the toast', async () => {
    clock.at = START - 60 * 60_000;
    const pauses = serve();
    const { user } = renderRoute('/app');

    await user.click(await screen.findByRole('switch', { name: 'Pause all bookings' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Pause all bookings?' });
    expect(pauses).toEqual([]);
    await user.click(within(confirm).getByRole('button', { name: 'Pause bookings' }));

    await waitFor(() => {
      expect(pauses).toEqual(['pause']);
    });
    expect(await screen.findByText('Bookings paused')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => {
      expect(pauses).toEqual(['pause', 'resume']);
    });
  });

  it('does nothing when the pause is not confirmed', async () => {
    clock.at = START - 60 * 60_000;
    const pauses = serve();
    const { user } = renderRoute('/app');

    await user.click(await screen.findByRole('switch', { name: 'Pause all bookings' }));
    await user.click(await screen.findByRole('button', { name: 'Keep open' }));

    expect(pauses).toEqual([]);
    expect(screen.getByRole('switch', { name: 'Pause all bookings' })).not.toBeChecked();
  });
});
