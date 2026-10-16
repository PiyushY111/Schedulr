import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import type { OverrideView, WeeklyRule } from '@scheduler/shared';
import { addDays, todayIn } from '@scheduler/shared';

import { API, ok, owner } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

const ZONE = 'Asia/Kolkata';
const ID = '11111111-1111-4111-8111-111111111111';
const rule = (weekday: number, startMinute: number, endMinute: number): WeeklyRule => ({
  weekday,
  startMinute,
  endMinute,
});
const WORKING_HOURS = [1, 2, 3, 4, 5].map((weekday) => rule(weekday, 540, 1020));

interface Captured {
  rules: unknown[];
  bulk: unknown[];
}

function serve({
  rules = WORKING_HOURS,
  overrides = [] as OverrideView[],
  me = owner,
  isDefault = true,
} = {}) {
  const schedule = {
    id: ID,
    name: 'Working hours',
    timeZone: ZONE,
    isDefault,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  };
  const captured: Captured = { rules: [], bulk: [] };
  server.use(
    http.get(`${API}/auth/me`, () => HttpResponse.json(ok({ me }))),
    http.get(`${API}/schedules`, () =>
      HttpResponse.json(ok([{ ...schedule, ruleCount: rules.length, usedBy: 2 }])),
    ),
    http.get(`${API}/schedules/${ID}`, () => HttpResponse.json(ok({ ...schedule, rules }))),
    http.get(`${API}/schedules/${ID}/overrides`, () => HttpResponse.json(ok(overrides))),
    http.put(`${API}/schedules/${ID}/rules`, async ({ request }) => {
      const body = (await request.json()) as { rules: WeeklyRule[] };
      captured.rules.push(body);
      return HttpResponse.json(ok({ rules: body.rules }));
    }),
    http.post(`${API}/schedules/${ID}/overrides/bulk`, async ({ request }) => {
      const body = await request.json();
      captured.bulk.push(body);
      return HttpResponse.json(ok([]));
    }),
  );
  return captured;
}

async function open(options?: Parameters<typeof serve>[0]) {
  const captured = serve(options);
  const view = renderRoute(`/app/availability/${ID}`);
  await screen.findByRole('heading', { name: 'Availability' });
  await screen.findByRole('checkbox', { name: 'Monday' });
  return { ...view, captured };
}

const dayRows = () =>
  screen.getAllByRole('group', { name: /day$/ }).map((row) => row.getAttribute('aria-label'));

describe('weekly hours', () => {
  it('redirects /app/availability to the default schedule', async () => {
    serve();
    const { router } = renderRoute('/app/availability');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/app/availability/${ID}`);
    });
  });

  it('loads rules into the right rows, Monday first', async () => {
    await open({ rules: [rule(1, 540, 720), rule(1, 780, 1020), rule(6, 600, 660)] });

    expect(dayRows()[0]).toBe('Monday');
    expect(screen.getByRole('checkbox', { name: 'Monday' })).toBeChecked();
    expect(screen.getByLabelText('Monday range 2 end')).toHaveValue('1020');
    expect(screen.getByRole('checkbox', { name: 'Tuesday' })).not.toBeChecked();
    expect(screen.getByLabelText('Saturday range 1 start')).toHaveValue('600');
  });

  it('starts on Sunday when the owner prefers it, with 12-hour times', async () => {
    await open({ me: { ...owner, weekStart: 'SUNDAY', timeFormat: 'H12' } });

    expect(dayRows()[0]).toBe('Sunday');
    expect(
      within(screen.getByLabelText('Monday range 1 end')).getByRole('option', { selected: true }),
    ).toHaveTextContent('5:00 PM');
  });

  it('shows an overlap inline and blocks saving', async () => {
    const { user } = await open();

    await user.click(screen.getByRole('button', { name: 'Add hours to Monday' }));
    await user.selectOptions(screen.getByLabelText('Monday range 2 start'), '960');

    expect(screen.getByLabelText('Monday range 2 start')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('This range overlaps another one on the same day')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save hours' })).toBeDisabled();
  });

  it('copies Monday to the weekdays after confirming', async () => {
    const { user, captured } = await open();
    await user.selectOptions(screen.getByLabelText('Monday range 1 start'), '480');

    await user.click(screen.getByRole('button', { name: 'Copy Monday to other days' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Weekdays' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Replace' }),
    );
    await user.click(screen.getByRole('button', { name: 'Save hours' }));

    await waitFor(() => {
      expect(captured.rules).toEqual([
        { rules: [1, 2, 3, 4, 5].map((weekday) => rule(weekday, 480, 1020)) },
      ]);
    });
    expect(screen.getByLabelText('Friday range 1 start')).toHaveValue('480');
  });

  it('saves 24:00 as 1440', async () => {
    const { user, captured } = await open({ rules: [rule(1, 540, 1020)] });

    await user.selectOptions(screen.getByLabelText('Monday range 1 end'), '1440');
    await user.click(screen.getByRole('button', { name: 'Save hours' }));

    await waitFor(() => {
      expect(captured.rules).toEqual([{ rules: [rule(1, 540, 1440)] }]);
    });
  });

  it('shows the schedule as the default once it is made the default', async () => {
    const { user } = await open({ isDefault: false });
    server.use(
      http.post(`${API}/schedules/${ID}/default`, () =>
        HttpResponse.json(ok({ id: ID, isDefault: true })),
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Make default' }));

    expect(await screen.findByText('Default', { selector: '*:not(option)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Make default' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Delete/ })).toBeDisabled();
  });

  it('lists the schedules as tabs with the open one marked', async () => {
    await open();

    const tabs = screen.getByRole('navigation', { name: 'Schedules' });
    expect(within(tabs).getByRole('link', { name: 'Working hours (default)' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('totals the week live while hours are edited', async () => {
    const { user } = await open();
    const summary = screen.getByRole('region', { name: 'Your week' });

    // Monday–Friday, 09:00–17:00.
    expect(summary).toHaveTextContent('Bookable time40 h');
    expect(summary).toHaveTextContent('Days open5 of 7');

    await user.click(screen.getByRole('checkbox', { name: 'Friday' }));

    expect(summary).toHaveTextContent('Bookable time32 h');
    expect(summary).toHaveTextContent('Days open4 of 7');
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
  });

  it('summarises the week for screen readers', async () => {
    await open({ rules: [rule(1, 540, 720), rule(1, 780, 1020), rule(3, 600, 660)] });

    expect(
      screen.getByRole('img', {
        name: /^Week preview: Mon 09:00–12:00, 13:00–17:00; Tue unavailable; Wed 10:00–11:00;/,
      }),
    ).toBeInTheDocument();
    const byDay = screen.getByRole('list', { name: 'Hours by day' });
    expect(
      within(byDay)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Monday: 09:00–12:00, 13:00–17:00',
      'Tuesday: unavailable',
      'Wednesday: 10:00–11:00',
      'Thursday: unavailable',
      'Friday: unavailable',
      'Saturday: unavailable',
      'Sunday: unavailable',
    ]);
  });
});

describe('date overrides', () => {
  const today = todayIn(ZONE);
  const label = (iso: string) =>
    new Intl.DateTimeFormat('en', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${iso}T00:00:00Z`));
  const day = (iso: string) => screen.getByRole('button', { name: new RegExp(`^${label(iso)}`) });

  it('selects 3 dates with the keyboard and marks them unavailable', async () => {
    const { user, captured } = await open();
    // Three future dates in one month: tomorrow if they fit in this month, else next month's 1st.
    const first = addDays(today, 1);
    const fits = addDays(first, 2).slice(0, 7) === today.slice(0, 7);
    if (!fits) await user.click(screen.getByRole('button', { name: 'Next month' }));
    const from = fits ? first : `${addDays(`${today.slice(0, 7)}-28`, 7).slice(0, 7)}-01`;

    day(from).focus();
    await user.keyboard(' ');
    await user.keyboard('{ArrowRight}');
    await user.keyboard(' ');
    await user.keyboard('{ArrowRight}');
    await user.keyboard(' ');
    await user.click(screen.getByRole('button', { name: 'Set hours for 3 dates' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Unavailable all day' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(captured.bulk).toEqual([
        { dates: [from, addDays(from, 1), addDays(from, 2)], unavailable: true, ranges: [] },
      ]);
    });
  });

  it('does not let past dates be selected', async () => {
    await open();
    const yesterday = addDays(today, -1);

    // On the 1st, yesterday is in last month, which cannot be opened at all.
    if (yesterday.slice(0, 7) === today.slice(0, 7)) {
      expect(day(yesterday)).toBeDisabled();
    } else {
      expect(screen.getByRole('button', { name: 'Previous month' })).toBeDisabled();
    }
    expect(day(today)).toBeEnabled();
  });

  it('opens an overridden date prefilled when it is clicked with nothing selected', async () => {
    // Today is always in the month shown first, and never in the past.
    const { user } = await open({
      overrides: [
        {
          id: '44444444-4444-4444-8444-444444444444',
          date: today,
          unavailable: true,
          ranges: [],
          source: 'MANUAL',
        },
      ],
    });

    await user.click(await screen.findByRole('button', { name: /, has override$/ }));
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByRole('radio', { name: 'Unavailable all day' })).toBeChecked();
    expect(within(dialog).getByRole('button', { name: 'Remove override' })).toBeInTheDocument();
  });

  it('prefills the dialog when editing an existing override', async () => {
    const date = addDays(today, 3);
    const { user } = await open({
      overrides: [
        {
          id: '33333333-3333-4333-8333-333333333333',
          date,
          unavailable: false,
          ranges: [{ startMinute: 600, endMinute: 720 }],
          source: 'MANUAL',
        },
      ],
    });

    const upcoming = await screen.findByRole('list', { name: 'Upcoming overrides' });
    await user.click(within(upcoming).getByRole('button', { name: /^Edit/ }));
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByRole('radio', { name: 'Custom hours' })).toBeChecked();
    expect(within(dialog).getByLabelText('Range 1 start')).toHaveValue('600');
    expect(within(dialog).getByLabelText('Range 1 end')).toHaveValue('720');
  });
});

describe('accessibility', () => {
  it('has no axe violations on the page or the override dialog', async () => {
    const { container, user } = await open();
    expect((await axe(container)).violations).toEqual([]);

    const today = todayIn(ZONE);
    const todayLabel = new Intl.DateTimeFormat('en', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${today}T00:00:00Z`));
    await user.click(screen.getByRole('button', { name: new RegExp(`^${todayLabel}`) }));
    await user.click(await screen.findByRole('button', { name: 'Set hours for 1 date' }));
    const dialog = await screen.findByRole('dialog');

    expect((await axe(dialog)).violations).toEqual([]);
  });

  it.each([
    ['new schedule', 'dialog', ['New schedule']],
    ['choose days', 'dialog', ['Copy Monday to other days', 'Choose days…']],
    ['copy overwrite', 'alertdialog', ['Copy Monday to other days', 'Weekdays']],
    ['delete schedule', 'alertdialog', ['Delete']],
  ] as const)('has no axe violations in the %s dialog', async (_name, role, steps) => {
    const { user } = await open({ isDefault: false });
    // Monday then differs from the other days, so copying it asks before overwriting.
    await user.selectOptions(screen.getByLabelText('Monday range 1 start'), '480');

    for (const step of steps) {
      const target =
        screen.queryByRole('menuitem', { name: step }) ??
        (await screen.findByRole('button', { name: step }));
      await user.click(target);
    }
    const dialog = await screen.findByRole(role);

    expect((await axe(dialog)).violations).toEqual([]);
  });
});
