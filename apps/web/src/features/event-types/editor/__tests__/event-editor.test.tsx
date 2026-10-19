import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import { eventSettingsSchema } from '@scheduler/shared';
import type { EventSettings, EventTypeView } from '@scheduler/shared';
import { EVENT_SETTINGS_MATRIX, VALID_EVENT_SETTINGS } from '@scheduler/shared/testing';

import { API, defaultSettings, eventTypeFixture, failure, ok } from '../../../../test/fixtures.ts';
import { renderRoute } from '../../../../test/render.tsx';
import { server } from '../../../../test/server.ts';

const SCHEDULE = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Working hours',
  timeZone: 'Asia/Kolkata',
  isDefault: true,
  ruleCount: 5,
  usedBy: 1,
  createdAt: '2026-09-01T10:00:00.000Z',
  updatedAt: '2026-09-01T10:00:00.000Z',
};
const EVENINGS = {
  ...SCHEDULE,
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Evenings',
  isDefault: false,
};

/** Every setting away from its default. */
const FULL: EventSettings = {
  bufferBeforeMin: 10,
  bufferAfterMin: 120,
  minNoticeMin: 1440,
  window: { type: 'RANGE', start: '2099-03-01', end: '2099-04-30' },
  slotStepMin: 15,
  dailyLimit: 4,
  weeklyLimit: 10,
  scheduleId: EVENINGS.id,
  guests: { allow: true, max: 3 },
  redirectUrl: 'https://example.com/thanks',
  timeZone: { mode: 'FIXED', zone: 'Europe/Berlin' },
  reschedulePolicy: { rescheduleMinNoticeMin: 60, cancelMinNoticeMin: 2880, maxReschedules: 2 },
  reminders: { offsetsMin: [1440, 60], invitee: true, owner: true },
  followUp: {
    enabled: true,
    offsetMin: 30,
    feedback: { mode: 'EXTERNAL', url: 'https://example.com/feedback' },
  },
  seats: null,
  approval: { required: false, expiryHours: 24 },
  recurring: { enabled: false, allowedFreqs: ['WEEKLY'], maxCount: 6 },
  waitlist: { enabled: false, maxEntries: 20 },
};

interface Captured {
  put: unknown[];
  patch: unknown[];
}

function serve(settings: EventSettings, overrides: Partial<EventTypeView> = {}) {
  const eventType = eventTypeFixture({
    title: 'Intro',
    slug: 'intro',
    durations: [15, 30],
    defaultDuration: 30,
    ...overrides,
  });
  const captured: Captured = { put: [], patch: [] };
  server.use(
    http.get(`${API}/event-types/${eventType.id}`, () =>
      HttpResponse.json(ok({ ...eventType, settings })),
    ),
    http.get(`${API}/event-types/${eventType.id}/settings`, () => HttpResponse.json(ok(settings))),
    http.get(`${API}/schedules`, () => HttpResponse.json(ok([SCHEDULE, EVENINGS]))),
    http.put(`${API}/event-types/${eventType.id}/settings`, async ({ request }) => {
      const body = await request.json();
      captured.put.push(body);
      return HttpResponse.json(ok(body));
    }),
    http.patch(`${API}/event-types/${eventType.id}`, async ({ request }) => {
      const body = (await request.json()) as Partial<EventTypeView>;
      captured.patch.push(body);
      return HttpResponse.json(ok({ ...eventType, ...body }));
    }),
  );
  return { eventType, captured };
}

async function open(settings: EventSettings, tab?: string) {
  const { eventType, captured } = serve(settings);
  const view = renderRoute(`/app/event-types/${eventType.id}${tab ? `?tab=${tab}` : ''}`);
  await screen.findByRole('heading', { name: 'Intro' });
  return { ...view, eventType, captured };
}

const save = () => screen.getByRole('button', { name: 'Save' });

describe('loading and saving', () => {
  it('shows every field from a full fixture and saves it back unchanged', async () => {
    const { user, captured } = await open(FULL, 'scheduling');

    expect(screen.getByLabelText('Schedule')).toHaveValue(EVENINGS.id);
    expect(screen.getByRole('radio', { name: 'Date range' })).toBeChecked();
    expect(screen.getByLabelText('Start date')).toHaveValue('2099-03-01');
    expect(screen.getByLabelText('Minimum notice')).toHaveValue(1);
    expect(screen.getByLabelText('Minimum notice unit')).toHaveValue('days');
    expect(screen.getByLabelText('Buffer after')).toHaveValue(2);
    expect(screen.getByLabelText('Buffer after unit')).toHaveValue('hours');
    await user.click(screen.getByRole('tab', { name: /Limits/ }));
    expect(screen.getByLabelText('Max per day')).toHaveValue(4);
    expect(screen.getByLabelText('Max reschedules')).toHaveValue(2);
    await user.click(screen.getByRole('tab', { name: /Invitee options/ }));
    expect(screen.getByLabelText('Max guests')).toHaveValue(3);
    expect(screen.getByLabelText('Fixed time zone')).toHaveValue('Europe/Berlin');

    await user.click(save());

    await waitFor(() => {
      expect(captured.put).toEqual([FULL]);
    });
    expect(captured.patch).toEqual([]);
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('shows the saved settings when the editor is opened again', async () => {
    const { user, router, eventType } = await open(defaultSettings, 'limits');
    server.use(http.get(`${API}/event-types`, () => HttpResponse.json(ok([eventType]))));

    await user.click(screen.getByRole('checkbox', { name: 'Limit bookings per day' }));
    await user.clear(screen.getByLabelText('Max per day'));
    await user.type(screen.getByLabelText('Max per day'), '5');
    await user.click(save());
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    await router.navigate('/app/event-types');
    await screen.findByRole('heading', { name: 'Event types' });
    await router.navigate(`/app/event-types/${eventType.id}?tab=limits`);

    expect(await screen.findByLabelText('Max per day')).toHaveValue(5);
  });

  it('keeps the tab in the URL', async () => {
    const { user, router } = await open(defaultSettings);

    await user.click(screen.getByRole('tab', { name: /Limits/ }));

    expect(router.state.location.search).toBe('?tab=limits');
  });

  it('patches only the changed details and marks the tab while dirty', async () => {
    const { user, captured } = await open(defaultSettings);

    await user.clear(screen.getByLabelText('Title'));
    await user.type(screen.getByLabelText('Title'), 'Deep dive');
    expect(screen.getByRole('tab', { name: /Details.*unsaved/ })).toBeInTheDocument();
    expect(screen.getByText('Unsaved changes: Details')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Scheduling/ }));
    await user.click(screen.getByRole('tab', { name: /Details/ }));
    expect(screen.getByLabelText('Title')).toHaveValue('Deep dive');
    await user.click(save());

    await waitFor(() => {
      expect(captured.patch).toEqual([{ title: 'Deep dive' }]);
    });
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /Details/ })).not.toHaveAccessibleName(/unsaved/);
    });
  });

  it('picks the next default when the default duration is removed', async () => {
    const { user, captured } = await open(defaultSettings);

    await user.click(screen.getByRole('button', { name: 'Remove 30 min' }));
    expect(screen.getByRole('radio', { name: 'Default: 15 min' })).toBeChecked();
    await user.click(save());

    await waitFor(() => {
      expect(captured.patch).toEqual([{ durations: [15], defaultDuration: 15 }]);
    });
  });

  it('adds a custom duration', async () => {
    const { user, captured } = await open(defaultSettings);

    await user.type(screen.getByLabelText('Custom duration (minutes)'), '90');
    await user.click(screen.getByRole('button', { name: 'Add duration' }));
    await user.click(save());

    await waitFor(() => {
      expect(captured.patch).toEqual([{ durations: [15, 30, 90] }]);
    });
  });

  it('turns an unchecked limit into null', async () => {
    const { user, captured } = await open({ ...defaultSettings, dailyLimit: 3 }, 'limits');

    await user.click(screen.getByRole('checkbox', { name: 'Limit bookings per day' }));
    await user.click(save());

    await waitFor(() => {
      expect(captured.put).toEqual([{ ...defaultSettings, dailyLimit: null }]);
    });
  });

  it('converts units to minutes', async () => {
    const { user, captured } = await open(defaultSettings, 'scheduling');

    await user.clear(screen.getByLabelText('Minimum notice'));
    await user.type(screen.getByLabelText('Minimum notice'), '3');
    await user.selectOptions(screen.getByLabelText('Minimum notice unit'), 'days');
    await user.click(save());

    await waitFor(() => {
      expect(captured.put).toEqual([{ ...defaultSettings, minNoticeMin: 3 * 1440 }]);
    });
  });
});

/** The label of the control each schema path is shown on. */
const LABELS: Record<string, string> = {
  bufferBeforeMin: 'Buffer before',
  bufferAfterMin: 'Buffer after',
  minNoticeMin: 'Minimum notice',
  'window.days': 'Days into the future',
  'window.start': 'Start date',
  'window.end': 'End date',
  dailyLimit: 'Max per day',
  weeklyLimit: 'Max per week',
  'guests.max': 'Max guests',
  redirectUrl: 'Redirect URL',
  'timeZone.zone': 'Fixed time zone',
  'reschedulePolicy.rescheduleMinNoticeMin': 'Reschedule notice',
  'reschedulePolicy.maxReschedules': 'Max reschedules',
};

const reachable = EVENT_SETTINGS_MATRIX.filter(
  (row) => !row.valid && row.path !== undefined && LABELS[row.path.join('.')] !== undefined,
).map((row) => {
  const input = { ...VALID_EVENT_SETTINGS, ...row.input };
  const result = eventSettingsSchema.safeParse(input);
  return {
    name: row.name,
    input,
    label: LABELS[row.path?.join('.') ?? ''] ?? '',
    message: result.error?.issues[0]?.message ?? '',
  };
});

describe('validation matrix in the UI', () => {
  it('covers at least 10 rows', () => {
    expect(reachable.length).toBeGreaterThanOrEqual(10);
  });

  it.each(reachable)('$name → shown on "$label"', async ({ input, label, message }) => {
    const { user, captured } = await open(input);

    await user.click(save());

    expect(await screen.findByLabelText(label)).toHaveAccessibleDescription(message);
    // Focus follows the tab switch, which goes through the URL.
    await waitFor(() => {
      expect(screen.getByLabelText(label)).toHaveFocus();
    });
    expect(captured.put).toEqual([]);
  });
});

describe('validation reached by clicking', () => {
  it('asks for real dates when "Date range" is chosen and left empty', async () => {
    const { user, captured } = await open(defaultSettings, 'scheduling');

    await user.click(screen.getByRole('radio', { name: 'Date range' }));
    await user.click(save());

    expect(await screen.findByLabelText('Start date')).toHaveAccessibleDescription(
      'Use a real date (YYYY-MM-DD)',
    );
    expect(screen.getByLabelText('End date')).toHaveAttribute('aria-invalid', 'true');
    expect(captured.put).toEqual([]);
  });

  it('says "Enter a whole number" when a number field is emptied', async () => {
    const { user, captured } = await open(defaultSettings, 'scheduling');

    await user.clear(screen.getByLabelText('Buffer before'));
    await user.click(save());

    expect(await screen.findByLabelText('Buffer before')).toHaveAccessibleDescription(
      'Enter a whole number',
    );
    expect(captured.put).toEqual([]);
  });
});

describe('server errors', () => {
  it('shows a 400 on minNoticeMin on that field, on the Scheduling tab', async () => {
    const { eventType } = serve(defaultSettings);
    server.use(
      http.put(`${API}/event-types/${eventType.id}/settings`, () =>
        HttpResponse.json(
          failure('VALIDATION_FAILED', 'Invalid request', {
            body: {
              formErrors: [],
              fieldErrors: {
                minNoticeMin: ['Minimum notice must be shorter than the booking window'],
              },
              issues: [
                {
                  path: ['minNoticeMin'],
                  message: 'Minimum notice must be shorter than the booking window',
                },
              ],
            },
          }),
          { status: 400 },
        ),
      ),
    );
    const { user } = renderRoute(`/app/event-types/${eventType.id}?tab=limits`);
    await screen.findByRole('heading', { name: 'Intro' });

    await user.click(save());

    // The field is mounted (in a hidden panel) before the 400 arrives: wait for the error itself.
    await waitFor(() => {
      expect(screen.getByLabelText('Minimum notice')).toHaveAccessibleDescription(
        'Minimum notice must be shorter than the booking window',
      );
    });
    // The tab switch goes through the URL, a moment after the error is set.
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /Scheduling/ })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });
  });

  it('puts the suggestion into the link on 409 SLUG_TAKEN', async () => {
    const { eventType } = serve(defaultSettings);
    server.use(
      http.patch(`${API}/event-types/${eventType.id}`, () =>
        HttpResponse.json(
          failure('SLUG_TAKEN', 'This link is already used', { suggestion: 'team-2' }),
          { status: 409 },
        ),
      ),
    );
    const { user } = renderRoute(`/app/event-types/${eventType.id}`);
    const link = await screen.findByLabelText('Link');

    await user.clear(link);
    await user.type(link, 'team');
    await user.click(save());

    expect(await screen.findByText('This link is already used')).toBeInTheDocument();
    expect(screen.getByLabelText('Link')).toHaveValue('team-2');
  });
});

describe('accessibility', () => {
  it.each(['details', 'scheduling', 'limits', 'invitee'])(
    'the %s tab has no axe violations',
    async (tab) => {
      const { container } = await open(FULL, tab);
      await within(container).findByRole('tabpanel');

      expect((await axe(container)).violations).toEqual([]);
    },
  );
});

describe('notifications tab (Phase 7 reminders)', () => {
  it('toggles presets, adds a custom reminder, removes one and saves offsets longest first', async () => {
    const { user, captured } = await open(defaultSettings, 'notifications');

    await user.click(screen.getByRole('button', { name: '15 min before', pressed: false }));
    await user.click(screen.getByRole('button', { name: 'Remove the 1 day reminder' }));
    await user.clear(screen.getByLabelText('Custom reminder'));
    await user.type(screen.getByLabelText('Custom reminder'), '2');
    await user.selectOptions(screen.getByRole('combobox', { name: /unit/i }), 'days');
    await user.click(screen.getByRole('button', { name: 'Add reminder' }));
    await user.click(screen.getByRole('switch', { name: 'Remind me' }));
    await user.click(save());

    await waitFor(() => {
      expect(captured.put).toEqual([
        {
          ...defaultSettings,
          reminders: { offsetsMin: [2880, 60, 15], invitee: true, owner: false },
        },
      ]);
    });
  });

  it('allows at most 5 reminders and says changes apply to future bookings', async () => {
    await open(
      {
        ...defaultSettings,
        reminders: { offsetsMin: [1440, 120, 60, 30, 10], invitee: true, owner: true },
      },
      'notifications',
    );

    expect(screen.getByRole('button', { name: '15 min before', pressed: false })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add reminder' })).toBeDisabled();
    expect(screen.getByText(/apply to bookings made after you save/)).toBeInTheDocument();
  });

  it('refuses a custom reminder outside 5 minutes … 7 days', async () => {
    const { user } = await open(defaultSettings, 'notifications');

    await user.clear(screen.getByLabelText('Custom reminder'));
    await user.type(screen.getByLabelText('Custom reminder'), '3');
    expect(screen.getByRole('button', { name: 'Add reminder' })).toBeDisabled();
    await user.clear(screen.getByLabelText('Custom reminder'));
    await user.type(screen.getByLabelText('Custom reminder'), '8');
    await user.selectOptions(screen.getByRole('combobox', { name: /unit/i }), 'days');
    expect(screen.getByRole('button', { name: 'Add reminder' })).toBeDisabled();
  });

  it('shows "No reminders" when all are removed, and has no axe violations', async () => {
    const { user, container } = await open(
      { ...defaultSettings, reminders: { offsetsMin: [60], invitee: true, owner: true } },
      'notifications',
    );

    await user.click(screen.getByRole('button', { name: 'Remove the 1 h reminder' }));

    expect(screen.getByText('No reminders are sent.')).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('notifications tab (Phase 10 follow-up and wording)', () => {
  it('turns on a follow-up 2 hours after with an external feedback form and saves it', async () => {
    const { user, captured } = await open(defaultSettings, 'notifications');

    await user.click(screen.getByRole('switch', { name: 'Send a follow-up email' }));
    await user.clear(screen.getByLabelText('Send after the meeting'));
    await user.type(screen.getByLabelText('Send after the meeting'), '2');
    await user.selectOptions(screen.getByLabelText('Send after the meeting unit'), 'hours');
    await user.click(screen.getByRole('radio', { name: 'My own feedback form' }));
    await user.type(screen.getByLabelText('Feedback form link'), 'https://forms.example.com/x');
    await user.click(save());

    await waitFor(() => {
      expect(captured.put).toEqual([
        {
          ...defaultSettings,
          followUp: {
            enabled: true,
            offsetMin: 120,
            feedback: { mode: 'EXTERNAL', url: 'https://forms.example.com/x' },
          },
        },
      ]);
    });
  });

  it('refuses a feedback link that is not https', async () => {
    const { user, captured } = await open(defaultSettings, 'notifications');

    await user.click(screen.getByRole('switch', { name: 'Send a follow-up email' }));
    await user.click(screen.getByRole('radio', { name: 'My own feedback form' }));
    await user.type(screen.getByLabelText('Feedback form link'), 'http://forms.example.com');
    await user.click(save());

    expect(await screen.findByText('Use a full https:// link')).toBeVisible();
    expect(captured.put).toEqual([]);
  });

  it('links to this event’s own wording for each email', async () => {
    const { eventType } = await open(defaultSettings, 'notifications');

    expect(
      screen.getByRole('link', {
        name: 'Edit wording: Follow-up after the meeting, to the invitee',
      }),
    ).toHaveAttribute(
      'href',
      `/app/settings/notifications/templates/FOLLOW_UP/INVITEE?eventTypeId=${eventType.id}`,
    );
  });
});

describe('group events (Phase 12)', () => {
  it('turns the event into a group of 25 that shows attendees, and switches guests off', async () => {
    const { user, captured } = await open(
      { ...defaultSettings, guests: { allow: true, max: 2 } },
      'invitee',
    );

    await user.click(screen.getByRole('radio', { name: /A group/ }));
    expect(screen.queryByLabelText('Max guests')).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText('Seats per time'));
    await user.type(screen.getByLabelText('Seats per time'), '25');
    await user.click(screen.getByRole('switch', { name: /Show invitees who else joined/ }));
    await user.click(save());

    await waitFor(() => {
      expect(captured.put).toEqual([
        { ...defaultSettings, guests: { allow: false }, seats: { limit: 25, showAttendees: true } },
      ]);
    });
  });

  it('refuses a one-seat group on the field', async () => {
    const { user, captured } = await open(
      { ...defaultSettings, seats: { limit: 10, showAttendees: false } },
      'invitee',
    );

    await user.clear(screen.getByLabelText('Seats per time'));
    await user.type(screen.getByLabelText('Seats per time'), '1');
    await user.click(save());

    expect(await screen.findByText('Allow at least 2 people')).toBeInTheDocument();
    expect(captured.put).toEqual([]);
  });

  it('goes back to one-on-one', async () => {
    const { user, captured } = await open(
      { ...defaultSettings, seats: { limit: 10, showAttendees: false } },
      'invitee',
    );

    await user.click(screen.getByRole('radio', { name: /One person/ }));
    await user.click(save());

    await waitFor(() => {
      expect(captured.put).toEqual([defaultSettings]);
    });
  });
});

describe('approvals (Phase 12 M2)', () => {
  it('turns on approval with a 48-hour expiry', async () => {
    const { user, captured } = await open(defaultSettings, 'invitee');

    await user.click(screen.getByRole('switch', { name: 'Requires approval' }));
    const hours = screen.getByLabelText(/Hours before an unanswered request expires/);
    await user.clear(hours);
    await user.type(hours, '48');
    await user.click(save());

    await waitFor(() => {
      expect(captured.put).toEqual([
        { ...defaultSettings, approval: { required: true, expiryHours: 48 } },
      ]);
    });
  });

  it('refuses an expiry over a week', async () => {
    const { user, captured } = await open(
      { ...defaultSettings, approval: { required: true, expiryHours: 24 } },
      'invitee',
    );

    const hours = screen.getByLabelText(/Hours before an unanswered request expires/);
    await user.clear(hours);
    await user.type(hours, '200');
    await user.click(save());

    expect(await screen.findByText('Wait at most 7 days (168 hours)')).toBeInTheDocument();
    expect(captured.put).toEqual([]);
  });
});

describe('recurring series (Phase 13 M5)', () => {
  it('lets invitees book weekly or every two weeks, up to 12 meetings', async () => {
    const { user, captured } = await open(defaultSettings, 'invitee');

    await user.click(screen.getByRole('switch', { name: 'Let invitees book a recurring series' }));
    await user.click(screen.getByRole('checkbox', { name: 'Every 2 weeks' }));
    const most = screen.getByLabelText(/Most meetings in one series/);
    await user.clear(most);
    await user.type(most, '12');
    await user.click(save());

    await waitFor(() => {
      expect(captured.put).toEqual([
        {
          ...defaultSettings,
          recurring: { enabled: true, allowedFreqs: ['WEEKLY', 'BIWEEKLY'], maxCount: 12 },
        },
      ]);
    });
  });

  it('needs a frequency, and at most 24 meetings', async () => {
    const { user, captured } = await open(
      { ...defaultSettings, recurring: { enabled: true, allowedFreqs: ['WEEKLY'], maxCount: 6 } },
      'invitee',
    );

    await user.click(screen.getByRole('checkbox', { name: 'Weekly' }));
    const most = screen.getByLabelText(/Most meetings in one series/);
    await user.clear(most);
    await user.type(most, '30');
    await user.click(save());

    expect(await screen.findByText('Choose at least one frequency')).toBeInTheDocument();
    expect(screen.getByText('Allow at most 24 meetings')).toBeInTheDocument();
    expect(captured.put).toEqual([]);
  });

  it('says why an event that needs approval cannot repeat', async () => {
    const { user, captured } = await open(
      { ...defaultSettings, approval: { required: true, expiryHours: 24 } },
      'invitee',
    );

    await user.click(screen.getByRole('switch', { name: 'Let invitees book a recurring series' }));
    await user.click(save());

    expect(
      await screen.findByText('Events that need your approval cannot be booked as a series'),
    ).toBeInTheDocument();
    expect(captured.put).toEqual([]);
  });
});

describe('waitlist (Phase 13 M6)', () => {
  it('turns the waitlist on with a cap per time', async () => {
    const { user, captured } = await open(defaultSettings, 'invitee');

    await user.click(
      screen.getByRole('switch', { name: 'Let invitees join a waitlist for full times' }),
    );
    const cap = screen.getByLabelText(/People waiting per time/);
    await user.clear(cap);
    await user.type(cap, '5');
    await user.click(save());

    await waitFor(() => {
      expect(captured.put).toEqual([
        { ...defaultSettings, waitlist: { enabled: true, maxEntries: 5 } },
      ]);
    });
  });

  it('lists who waits, offers a time now and removes someone', async () => {
    const actions: string[] = [];
    const entry = {
      id: '9f000000-0000-4000-8000-000000000001',
      target: { type: 'SLOT', startUtc: '2026-10-09T05:00:00Z', endUtc: '2026-10-09T05:30:00Z' },
      position: 1,
      status: 'WAITING',
      name: 'Sam Lee',
      email: 'sam@example.com',
      timeZone: 'Asia/Kolkata',
      createdAt: '2026-10-01T00:00:00Z',
      offerExpiresAt: null,
      offeredSlotUtc: null,
    };
    server.use(
      http.get(`${API}/event-types/:id/waitlist`, () => HttpResponse.json(ok([entry]))),
      http.post(`${API}/event-types/:id/waitlist/:entryId/offer`, () => {
        actions.push('offer');
        return HttpResponse.json(ok({ queued: true }), { status: 202 });
      }),
      http.delete(`${API}/event-types/:id/waitlist/:entryId`, () => {
        actions.push('remove');
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = await open(defaultSettings, 'waitlist');

    const table = await screen.findByRole('table', { name: 'People on the waitlist' });
    expect(within(table).getByText('sam@example.com')).toBeInTheDocument();
    await user.click(
      within(table).getByRole('button', { name: 'Offer a free time to Sam Lee now' }),
    );
    await user.click(
      within(table).getByRole('button', { name: 'Remove Sam Lee from the waitlist' }),
    );

    await waitFor(() => {
      expect(actions).toEqual(['offer', 'remove']);
    });
  });
});
