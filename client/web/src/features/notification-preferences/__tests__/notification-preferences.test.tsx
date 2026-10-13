import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import {
  DEFAULT_DIGEST_SETTINGS,
  DEFAULT_EMAIL_TRACKING,
  DEFAULT_NOTIFICATION_CHANNELS,
  TEMPLATE_SLOTS,
} from '@scheduler/shared';
import type { NotificationPreferencesView } from '@scheduler/shared';

import { API, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

/** Phase 10 M5: Settings → Notifications → booking alerts, daily agenda, weekly summary. */
const PATH = '/app/settings/notifications';

const stored: NotificationPreferencesView = {
  channels: DEFAULT_NOTIFICATION_CHANNELS,
  ...DEFAULT_DIGEST_SETTINGS,
  emailTracking: DEFAULT_EMAIL_TRACKING,
  trackingAvailable: true,
  timeZone: 'Asia/Kolkata',
};

const saved: unknown[] = [];

function serve({ failSave = false, trackingAvailable = true } = {}) {
  saved.length = 0;
  server.use(
    http.get(`${API}/notification-templates`, () =>
      HttpResponse.json(
        ok({
          items: TEMPLATE_SLOTS.map((slot) => ({
            ...slot,
            global: null,
            eventOverrides: 0,
            lastFallbackAt: null,
          })),
          eventTemplates: [],
        }),
      ),
    ),
    http.get(`${API}/push/subscriptions`, () => HttpResponse.json(ok([]))),
    http.get(`${API}/push/public-key`, () => HttpResponse.json(ok({ publicKey: null }))),
    http.get(`${API}/notification-preferences`, () =>
      HttpResponse.json(ok({ ...stored, trackingAvailable })),
    ),
    http.put(`${API}/notification-preferences`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      saved.push(body);
      if (failSave) {
        return HttpResponse.json(failure('INTERNAL', 'Something went wrong'), { status: 500 });
      }
      return HttpResponse.json(ok({ ...body, trackingAvailable, timeZone: 'Asia/Kolkata' }));
    }),
  );
}

const lastSaved = () => saved.at(-1) as NotificationPreferencesView;

beforeEach(() => {
  serve();
});

describe('booking alerts', () => {
  it('shows email and push for each booking change, all on by default', async () => {
    renderRoute(PATH);
    const alerts = await screen.findByRole('region', { name: 'Booking alerts' });

    for (const name of [
      'Email for new bookings',
      'Browser push for new bookings',
      'Email for rescheduled bookings',
      'Browser push for cancelled bookings',
    ]) {
      expect(within(alerts).getByRole('switch', { name })).toBeChecked();
    }
  });

  it('saves a change right away, keeping everything else', async () => {
    const { user } = renderRoute(PATH);
    const alerts = await screen.findByRole('region', { name: 'Booking alerts' });

    await user.click(within(alerts).getByRole('switch', { name: 'Email for cancelled bookings' }));

    await waitFor(() => {
      expect(lastSaved()).toEqual({
        channels: { ...DEFAULT_NOTIFICATION_CHANNELS, cancelled: { email: false, push: true } },
        ...DEFAULT_DIGEST_SETTINGS,
        emailTracking: DEFAULT_EMAIL_TRACKING,
      });
    });
    expect(
      within(alerts).getByRole('switch', { name: 'Email for cancelled bookings' }),
    ).not.toBeChecked();
  });

  it('puts the switch back and says so when saving fails', async () => {
    serve({ failSave: true });
    const { user } = renderRoute(PATH);
    const alerts = await screen.findByRole('region', { name: 'Booking alerts' });
    const toggle = within(alerts).getByRole('switch', { name: 'Browser push for new bookings' });

    await user.click(toggle);

    await waitFor(() => {
      expect(toggle).toBeChecked();
    });
    expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument();
  });
});

describe('daily agenda and weekly summary', () => {
  it('shows the times in the owner’s zone', async () => {
    renderRoute(PATH);
    const agenda = await screen.findByRole('region', { name: 'Daily agenda' });

    expect(within(agenda).getByLabelText('Send at')).toHaveValue('07:30');
    expect(within(agenda).getByText(/Asia\/Kolkata/)).toBeInTheDocument();
  });

  it('saves a new agenda time on a 15-minute step', async () => {
    const { user } = renderRoute(PATH);
    const agenda = await screen.findByRole('region', { name: 'Daily agenda' });

    await user.selectOptions(within(agenda).getByLabelText('Send at'), '06:45');

    await waitFor(() => {
      expect(lastSaved()).toMatchObject({ agendaLocalTime: '06:45' });
    });
  });

  it('hides the agenda options once it is turned off', async () => {
    const { user } = renderRoute(PATH);
    const agenda = await screen.findByRole('region', { name: 'Daily agenda' });

    await user.click(within(agenda).getByRole('switch', { name: 'Send a daily agenda' }));

    await waitFor(() => {
      expect(lastSaved()).toMatchObject({ agendaEnabled: false });
    });
    expect(within(agenda).queryByLabelText('Send at')).not.toBeInTheDocument();
  });

  it('warns that night-time sends can move on daylight-saving change days', async () => {
    const { user } = renderRoute(PATH);
    const agenda = await screen.findByRole('region', { name: 'Daily agenda' });

    await user.selectOptions(within(agenda).getByLabelText('Send at'), '02:30');

    expect(await within(agenda).findByText(/daylight saving/i)).toBeInTheDocument();
  });

  it('saves the weekly summary’s day and time', async () => {
    const { user } = renderRoute(PATH);
    const weekly = await screen.findByRole('region', { name: 'Weekly summary' });

    await user.selectOptions(within(weekly).getByLabelText('Day'), '7');
    await user.selectOptions(within(weekly).getByLabelText('Send at'), '18:00');

    await waitFor(() => {
      expect(lastSaved()).toMatchObject({ weeklyWeekday: 7, weeklyLocalTime: '18:00' });
    });
  });

  it('has no accessibility violations', async () => {
    const { container } = renderRoute(PATH);
    await screen.findByRole('region', { name: 'Weekly summary' });

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('email tracking (Phase 10 M8)', () => {
  it('offers a switch per kind of email, all off by default', async () => {
    renderRoute(PATH);
    const tracking = await screen.findByRole('region', { name: 'Open and click tracking' });

    for (const name of ['Track booking emails', 'Track reminders', 'Track digests']) {
      expect(within(tracking).getByRole('switch', { name })).not.toBeChecked();
    }
    expect(within(tracking).getByText(/approximate/i)).toBeInTheDocument();
  });

  it('saves one kind right away and never sends the read-only flag back', async () => {
    const { user } = renderRoute(PATH);
    const tracking = await screen.findByRole('region', { name: 'Open and click tracking' });

    await user.click(within(tracking).getByRole('switch', { name: 'Track reminders' }));

    await waitFor(() => {
      expect(lastSaved()).toMatchObject({
        emailTracking: { TRANSACTIONAL: false, REMINDER: true, DIGEST: false },
      });
    });
    expect(lastSaved()).not.toHaveProperty('trackingAvailable');
    expect(within(tracking).getByRole('switch', { name: 'Track reminders' })).toBeChecked();
  });

  it('is hidden when tracking is not enabled on the server', async () => {
    serve({ trackingAvailable: false });
    renderRoute(PATH);
    await screen.findByRole('region', { name: 'Weekly summary' });

    expect(
      screen.queryByRole('region', { name: 'Open and click tracking' }),
    ).not.toBeInTheDocument();
  });
});
