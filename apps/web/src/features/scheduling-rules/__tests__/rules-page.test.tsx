import { screen, waitFor, within } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import type { GlobalRulePreview, GlobalRuleView } from '@scheduler/shared';

import { API, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

const PATH = '/app/settings/scheduling-rules';
const RULE_ID = '22222222-2222-4222-8222-222222222222';

const NO_EFFECT: GlobalRulePreview = { eventTypeId: 'et-1', removed: 0, days: [] };

interface Captured {
  posts: unknown[];
  patches: unknown[];
  previews: unknown[];
}

type Answer = (body: unknown) => Response | Promise<Response>;

interface ServeOptions {
  rules?: GlobalRuleView[];
  preview?: () => Response | Promise<Response>;
  create?: Answer;
  /** Defaults to the stored rule with the patch applied. */
  patch?: Answer;
}

function serve({
  rules = [],
  preview = () => HttpResponse.json(ok(NO_EFFECT)),
  create = (body) =>
    HttpResponse.json(ok({ ...(body as object), id: RULE_ID, position: 0 }), { status: 201 }),
  patch,
}: ServeOptions = {}) {
  let state = rules;
  const captured: Captured = { posts: [], patches: [], previews: [] };
  server.use(
    http.get(`${API}/global-rules`, () => HttpResponse.json(ok(state))),
    http.post(`${API}/global-rules/preview`, async ({ request }) => {
      captured.previews.push(await request.json());
      return preview();
    }),
    http.post(`${API}/global-rules`, async ({ request }) => {
      const body = await request.json();
      captured.posts.push(body);
      return create(body);
    }),
    http.patch(`${API}/global-rules/:id`, async ({ request }) => {
      const body = await request.json();
      captured.patches.push(body);
      const answer: Answer =
        patch ?? ((patched) => HttpResponse.json(ok({ ...state[0], ...(patched as object) })));
      const response = await answer(body);
      if (response.ok) {
        state = state.map((rule) => ({ ...rule, ...(body as object) }));
      }
      return response;
    }),
  );
  return captured;
}

async function open(options?: ServeOptions) {
  const captured = serve(options);
  const view = renderRoute(PATH);
  await screen.findByRole('heading', { name: 'Scheduling rules', level: 2 });
  return { ...view, captured };
}

const card = (name: string) => screen.getByRole('region', { name });

describe('scheduling rules page', () => {
  it('lays out limits and protected time, and has no axe violations', async () => {
    const { container } = await open();

    expect(screen.getByRole('heading', { name: 'Limits' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Protected time' })).toBeInTheDocument();
    for (const name of [
      'Meetings per day',
      'Meetings per week',
      'Meeting hours per day',
      'Gap between meetings',
      'Meeting-free days',
    ]) {
      expect(screen.getByRole('switch', { name })).not.toBeChecked();
    }
    expect((await axe(container)).violations).toEqual([]);
  });

  it('is linked from the settings navigation', async () => {
    await open();

    expect(
      within(screen.getByRole('navigation', { name: 'Settings sections' })).getByRole('link', {
        name: 'Scheduling rules',
      }),
    ).toHaveAttribute('href', PATH);
  });
});

describe('rule forms', () => {
  it('shows the schema message for an invalid limit and sends nothing', async () => {
    const { user, captured } = await open();
    const perDay = within(card('Meetings per day'));

    await user.clear(perDay.getByLabelText('Most meetings in a day'));
    await user.type(perDay.getByLabelText('Most meetings in a day'), '0');
    await user.click(perDay.getByRole('button', { name: 'Turn on' }));

    expect(await perDay.findByText('Use at least 1')).toBeInTheDocument();
    expect(captured.posts).toEqual([]);
  });

  it('turns on meetings per day with the exact payload', async () => {
    const { user, captured } = await open();
    const perDay = within(card('Meetings per day'));

    await user.clear(perDay.getByLabelText('Most meetings in a day'));
    await user.type(perDay.getByLabelText('Most meetings in a day'), '6');
    await user.click(perDay.getByRole('button', { name: 'Turn on' }));

    await waitFor(() => {
      expect(captured.posts).toEqual([
        { type: 'MAX_MEETINGS_PER_DAY', config: { limit: 6 }, active: true },
      ]);
    });
  });

  it('sends meetings per week, hours per day and the gap as typed', async () => {
    const { user, captured } = await open();

    const perWeek = within(card('Meetings per week'));
    await user.clear(perWeek.getByLabelText('Most meetings in a week'));
    await user.type(perWeek.getByLabelText('Most meetings in a week'), '12');
    await user.click(perWeek.getByRole('button', { name: 'Turn on' }));

    const hours = within(card('Meeting hours per day'));
    await user.selectOptions(hours.getByLabelText('Most time in meetings per day'), '150');
    await user.click(hours.getByRole('button', { name: 'Turn on' }));

    const gap = within(card('Gap between meetings'));
    await user.clear(gap.getByLabelText('Minutes between meetings'));
    await user.type(gap.getByLabelText('Minutes between meetings'), '30');
    await user.click(gap.getByRole('button', { name: 'Turn on' }));

    await waitFor(() => {
      expect(captured.posts).toEqual([
        { type: 'MAX_MEETINGS_PER_WEEK', config: { limit: 12 }, active: true },
        { type: 'MAX_MEETING_HOURS_PER_DAY', config: { minutes: 150 }, active: true },
        { type: 'MIN_GAP', config: { minutes: 30 }, active: true },
      ]);
    });
  });

  it('sends meeting-free weekdays sorted Monday-first', async () => {
    const { user, captured } = await open();
    const free = within(card('Meeting-free days'));

    await user.click(free.getByRole('checkbox', { name: 'Monday' }));
    await user.click(free.getByRole('button', { name: 'Turn on' }));

    await waitFor(() => {
      expect(captured.posts).toEqual([
        { type: 'MEETING_FREE_WEEKDAYS', config: { weekdays: [1, 5] }, active: true },
      ]);
    });
  });

  it('adds a focus block and saves it with its label and times', async () => {
    const { user, captured } = await open();

    await user.click(screen.getByRole('button', { name: 'Add focus block' }));
    const focus = within(card('Focus block'));
    await user.type(focus.getByLabelText('Label (optional)'), 'Deep work');
    const named = within(card('Focus block: Deep work'));
    await user.selectOptions(named.getByRole('combobox', { name: 'End' }), String(12 * 60));
    await user.click(named.getByRole('button', { name: 'Turn on' }));

    await waitFor(() => {
      expect(captured.posts).toEqual([
        {
          type: 'FOCUS_BLOCK',
          config: {
            weekdays: [1, 2, 3, 4, 5],
            startMinute: 540,
            endMinute: 720,
            label: 'Deep work',
          },
          active: true,
        },
      ]);
    });
  });

  it('refuses a focus block that ends before it starts', async () => {
    const { user, captured } = await open();

    await user.click(screen.getByRole('button', { name: 'Add focus block' }));
    const focus = within(card('Focus block'));
    await user.selectOptions(focus.getByRole('combobox', { name: 'End' }), String(8 * 60));
    await user.click(focus.getByRole('button', { name: 'Turn on' }));

    expect(await focus.findByText('End must be after start')).toBeInTheDocument();
    expect(captured.posts).toEqual([]);
  });

  it('puts server validation issues on their field', async () => {
    const { user } = await open({
      create: () =>
        HttpResponse.json(
          failure('VALIDATION_FAILED', 'Invalid request', {
            body: { issues: [{ path: ['config', 'limit'], message: 'Too many for us' }] },
          }),
          { status: 400 },
        ),
    });
    const perDay = within(card('Meetings per day'));

    await user.click(perDay.getByRole('button', { name: 'Turn on' }));

    expect(await perDay.findByText('Too many for us')).toBeInTheDocument();
    expect(perDay.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows a 409 (the rule already exists) in the card', async () => {
    const { user } = await open({
      create: () =>
        HttpResponse.json(failure('CONFLICT', 'You already have this rule; edit it instead'), {
          status: 409,
        }),
    });
    const perDay = within(card('Meetings per day'));

    await user.click(perDay.getByRole('button', { name: 'Turn on' }));

    expect(await perDay.findByRole('alert')).toHaveTextContent(
      'You already have this rule; edit it instead',
    );
  });

  it('can be completed with the keyboard only', async () => {
    const { user, captured } = await open();
    const input = within(card('Meetings per day')).getByLabelText('Most meetings in a day');

    input.focus();
    await user.clear(input);
    await user.keyboard('3');
    await user.tab();
    expect(within(card('Meetings per day')).getByRole('button', { name: 'Turn on' })).toHaveFocus();
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(captured.posts).toEqual([
        { type: 'MAX_MEETINGS_PER_DAY', config: { limit: 3 }, active: true },
      ]);
    });
  });
});

describe('switching a stored rule', () => {
  const stored: GlobalRuleView = {
    id: RULE_ID,
    type: 'MAX_MEETINGS_PER_DAY',
    config: { limit: 4 },
    active: true,
    position: 0,
  };

  it('sends PATCH active:false and flips the switch before the server answers', async () => {
    const { user, captured } = await open({
      rules: [stored],
      patch: async (body) => {
        await delay(300);
        return HttpResponse.json(ok({ ...stored, ...(body as object) }));
      },
    });
    const toggle = await screen.findByRole('switch', { name: 'Meetings per day' });
    await waitFor(() => {
      expect(toggle).toBeChecked();
    });

    await user.click(toggle);

    // The server takes 300 ms; the switch is off well before that.
    await waitFor(
      () => {
        expect(toggle).not.toBeChecked();
      },
      { timeout: 250 },
    );
    await waitFor(() => {
      expect(captured.patches).toEqual([{ active: false }]);
    });
  });

  it('flips back when the server refuses', async () => {
    const { user } = await open({
      rules: [stored],
      patch: () => HttpResponse.json(failure('INTERNAL', 'Something broke'), { status: 500 }),
    });
    const toggle = await screen.findByRole('switch', { name: 'Meetings per day' });
    await waitFor(() => {
      expect(toggle).toBeChecked();
    });

    await user.click(toggle);

    await waitFor(() => {
      expect(toggle).toBeChecked();
    });
  });
});

describe('rule preview', () => {
  it('shows how many slots the rule removes, and on which days', async () => {
    await open({
      preview: () =>
        HttpResponse.json(
          ok({
            eventTypeId: 'et-1',
            removed: 7,
            days: [
              { date: '2026-10-07', removed: 4 },
              { date: '2026-10-08', removed: 3 },
            ],
          }),
        ),
    });

    const perDay = within(card('Meetings per day'));
    expect(
      await perDay.findByText('This removes 7 slots in the next 14 days.'),
    ).toBeInTheDocument();
    expect(perDay.getByText(/Wednesday, October 7, 2026: 4 slots/)).toBeInTheDocument();
  });

  it('says it is checking while the server thinks', async () => {
    await open({
      preview: async () => {
        await delay('infinite');
        return HttpResponse.json(ok(NO_EFFECT));
      },
    });

    expect(
      await within(card('Meetings per day')).findByText(
        'Checking the effect on your booking page…',
      ),
    ).toBeInTheDocument();
  });

  it('handles a failed preview', async () => {
    await open({
      preview: () => HttpResponse.json(failure('INTERNAL', 'x'), { status: 500 }),
    });

    expect(
      await within(card('Meetings per day')).findByText('Could not preview this rule right now.'),
    ).toBeInTheDocument();
  });
});
