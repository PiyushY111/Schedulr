import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RoutingFormView, RoutingTestResult } from '@scheduler/routing';

import { API, eventTypeFixture, failure, ok, owner } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server, signedOut } from '../../../test/server.ts';

/** Phase 13 M4: the owner's routing form pages and the public form. */
const SALES = eventTypeFixture({ title: 'Sales call', slug: 'sales-call' });
const FORM_ID = '9f000000-0000-4000-8000-000000000001';
const RULE_ID = '9f000000-0000-4000-8000-0000000000aa';

const FIELDS: RoutingFormView['fields'] = [
  { id: 'name', label: 'Your name', type: 'SHORT_TEXT', required: true },
  { id: 'email', label: 'Work email', type: 'EMAIL', required: true },
  {
    id: 'topic',
    label: 'What do you need?',
    type: 'SINGLE_SELECT',
    required: true,
    options: ['Sales', 'Support'],
  },
];

const form = (overrides: Partial<RoutingFormView> = {}): RoutingFormView => ({
  id: FORM_ID,
  slug: 'contact',
  title: 'Contact us',
  description: null,
  active: true,
  fields: FIELDS,
  fallback: { type: 'message', text: 'Thanks!' },
  rules: [
    {
      id: RULE_ID,
      position: 0,
      match: 'all',
      conditions: [{ fieldId: 'topic', operator: 'equals', value: 'Sales', negate: false }],
      target: { type: 'event_type', eventTypeId: SALES.id, prefill: { name: 'name' } },
    },
  ],
  publicUrl: `http://localhost/${owner.username}/r/contact`,
  createdAt: '2026-10-01T00:00:00.000Z',
  updatedAt: '2026-10-01T00:00:00.000Z',
  ...overrides,
});

function serveOwner(current = form()) {
  const sent: { method: string; path: string; body: unknown }[] = [];
  const record = async (request: Request, path: string) => {
    const body: unknown = await request.json().catch(() => undefined);
    sent.push({ method: request.method, path, body });
  };
  server.use(
    http.get(`${API}/event-types`, () => HttpResponse.json(ok([SALES]))),
    http.get(`${API}/event-types/:id/questions`, () => HttpResponse.json(ok([]))),
    http.get(`${API}/routing-forms`, () =>
      HttpResponse.json(
        ok([
          {
            id: FORM_ID,
            slug: 'contact',
            title: 'Contact us',
            active: true,
            ruleCount: 1,
            submissionCount: 4,
            publicUrl: current.publicUrl,
          },
        ]),
      ),
    ),
    http.get(`${API}/routing-forms/:id`, () => HttpResponse.json(ok(current))),
    http.post(`${API}/routing-forms`, async ({ request }) => {
      await record(request, 'create');
      return HttpResponse.json(ok(current), { status: 201 });
    }),
    http.post(`${API}/routing-forms/:id/rules`, async ({ request }) => {
      await record(request, 'add-rule');
      return HttpResponse.json(ok(current), { status: 201 });
    }),
    http.put(`${API}/routing-forms/:id/fields`, async ({ request }) => {
      await record(request, 'fields');
      return HttpResponse.json(
        failure('FIELD_IN_USE', 'in use', {
          fieldIds: ['topic'],
          rules: [{ id: RULE_ID, position: 0 }],
          fallback: false,
        }),
        { status: 409 },
      );
    }),
  );
  return sent;
}

describe('owner: routing forms', () => {
  it('lists forms with their counts', async () => {
    serveOwner();

    renderRoute('/app/routing-forms');

    expect(await screen.findByRole('link', { name: 'Contact us' })).toHaveAttribute(
      'href',
      `/app/routing-forms/${FORM_ID}`,
    );
    expect(screen.getByText('1 rules · 4 submissions')).toBeInTheDocument();
  });

  it('creates a form with a slug from its title and the default fallback', async () => {
    const sent = serveOwner();
    const { user, router } = renderRoute('/app/routing-forms');

    await user.click(await screen.findByRole('button', { name: 'New form' }));
    await user.type(screen.getByLabelText('Title'), 'Sales vs Support');
    await user.click(screen.getByRole('button', { name: 'Create form' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/app/routing-forms/${FORM_ID}`);
    });
    expect(sent[0]?.body).toMatchObject({
      title: 'Sales vs Support',
      slug: 'sales-vs-support',
      fallback: { type: 'message' },
    });
  });

  it('adds a rule from condition rows and a target', async () => {
    const sent = serveOwner();
    const { user } = renderRoute(`/app/routing-forms/${FORM_ID}?tab=rules`);

    await user.click(await screen.findByRole('button', { name: 'Add rule' }));
    const conditions = screen.getByRole('list', { name: 'Conditions' });
    await user.selectOptions(
      within(conditions).getByRole('combobox', { name: 'Question' }),
      'topic',
    );
    await user.selectOptions(
      within(conditions).getByRole('combobox', { name: 'Value for What do you need?' }),
      'Support',
    );
    await user.selectOptions(screen.getByLabelText('Send them to'), 'message');
    await user.clear(screen.getByLabelText('Message'));
    await user.type(screen.getByLabelText('Message'), 'Write to support@example.com');
    await user.click(screen.getByRole('button', { name: 'Save rule' }));

    await waitFor(() => {
      expect(sent).toEqual([
        {
          method: 'POST',
          path: 'add-rule',
          body: {
            match: 'all',
            conditions: [{ fieldId: 'topic', operator: 'equals', negate: false, value: 'Support' }],
            target: { type: 'message', text: 'Write to support@example.com' },
          },
        },
      ]);
    });
  });

  it('explains which rules still use a deleted question', async () => {
    serveOwner();
    const { user } = renderRoute(`/app/routing-forms/${FORM_ID}?tab=questions`);

    await user.click(await screen.findByRole('button', { name: 'Delete What do you need?' }));
    await user.click(screen.getByRole('button', { name: 'Save questions' }));

    expect(await screen.findByText(/still used by Rule 1/)).toBeInTheDocument();
  });

  it('reorders questions from the keyboard-reachable Move buttons', async () => {
    const sent = serveOwner();
    const { user } = renderRoute(`/app/routing-forms/${FORM_ID}?tab=questions`);

    await user.click(await screen.findByRole('button', { name: 'Move Work email up' }));
    await user.click(screen.getByRole('button', { name: 'Save questions' }));

    await waitFor(() => {
      expect((sent[0]?.body as { fields: { id: string }[] }).fields.map((f) => f.id)).toEqual([
        'email',
        'name',
        'topic',
      ]);
    });
  });

  it('shows the matched rule and the trace in the test panel', async () => {
    serveOwner();
    const result: RoutingTestResult = {
      matched: { ruleId: RULE_ID },
      target: { type: 'event_type', eventTypeId: SALES.id, prefill: {} },
      trace: [
        {
          ruleId: RULE_ID,
          position: 0,
          match: 'all',
          matched: true,
          conditions: [
            {
              fieldId: 'topic',
              operator: 'equals',
              negate: false,
              actual: 'sales',
              expected: 'sales',
              result: true,
            },
          ],
        },
      ],
    };
    server.use(http.post(`${API}/routing-forms/:id/test`, () => HttpResponse.json(ok(result))));
    const { user } = renderRoute(`/app/routing-forms/${FORM_ID}?tab=test`);

    await user.selectOptions(await screen.findByLabelText('What do you need?'), 'Sales');
    await user.click(screen.getByRole('button', { name: 'Test these answers' }));

    expect(
      await screen.findByRole('heading', { name: 'Result: Rule 1 → Book an event' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Matched')).toBeInTheDocument();
  });

  it('shows stats and offers the CSV', async () => {
    serveOwner();
    server.use(
      http.get(`${API}/routing-forms/:id/stats`, () =>
        HttpResponse.json(
          ok({
            total: 4,
            booked: 1,
            conversion: 0.5,
            rows: [
              {
                ruleId: RULE_ID,
                position: 0,
                targetType: 'EVENT_TYPE',
                eventTypeId: SALES.id,
                submissions: 2,
                bookings: 1,
              },
            ],
          }),
        ),
      ),
    );

    renderRoute(`/app/routing-forms/${FORM_ID}?tab=stats`);

    expect(await screen.findByText('50%')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Sales call' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Export CSV/ })).toHaveAttribute(
      'href',
      expect.stringMatching(new RegExp(`/routing-forms/${FORM_ID}/submissions\\.csv$`)),
    );
  });
});

describe('public: /:username/r/:formSlug', () => {
  const PUBLIC = `${API}/public/routing/${owner.username}/contact`;
  const page = () =>
    http.get(PUBLIC, () =>
      HttpResponse.json(
        ok({ form: { title: 'Contact us', description: 'Two questions.', fields: FIELDS } }),
      ),
    );

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function fillIn(user: ReturnType<typeof renderRoute>['user'], topic: string) {
    await user.type(await screen.findByLabelText(/Your name/), 'Sam Lee');
    await user.type(screen.getByLabelText(/Work email/), 'sam@example.com');
    await user.click(screen.getByRole('radio', { name: topic }));
    await user.click(screen.getByRole('button', { name: /Continue/ }));
  }

  it('checks required answers before sending', async () => {
    let sent = 0;
    server.use(
      signedOut(),
      page(),
      http.post(PUBLIC, () => {
        sent += 1;
        return HttpResponse.json(ok({ target: { type: 'message', text: 'x' } }));
      }),
    );
    const { user } = renderRoute(`/${owner.username}/r/contact`);

    await user.click(await screen.findByRole('button', { name: /Continue/ }));

    expect(screen.getByLabelText(/Your name/)).toHaveAttribute('aria-invalid', 'true');
    expect(sent).toBe(0);
  });

  it('opens the booking page with the prefill and the routing token', async () => {
    let body: unknown;
    server.use(
      signedOut(),
      page(),
      http.post(PUBLIC, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          ok({
            target: {
              type: 'event_type',
              url: `http://localhost/${owner.username}/sales-call?name=Sam+Lee&rs=opaque`,
            },
          }),
        );
      }),
    );
    const { user, router } = renderRoute(`/${owner.username}/r/contact?utm_source=news`);

    await fillIn(user, 'Sales');

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/${owner.username}/sales-call`);
    });
    expect(router.state.location.search).toBe('?name=Sam+Lee&rs=opaque');
    expect(body).toEqual({
      answers: { name: 'Sam Lee', email: 'sam@example.com', topic: 'Sales' },
      utm: { utm_source: 'news' },
    });
  });

  it('shows a message target with its markdown, escaped', async () => {
    server.use(
      signedOut(),
      page(),
      http.post(PUBLIC, () =>
        HttpResponse.json(ok({ target: { type: 'message', text: 'Write to **support**.' } })),
      ),
    );
    const { user } = renderRoute(`/${owner.username}/r/contact`);

    await fillIn(user, 'Support');

    expect((await screen.findByText('support')).tagName).toBe('STRONG');
  });

  it('goes to an external target', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', {
      href: window.location.href,
      origin: window.location.origin,
      assign,
    });
    server.use(
      signedOut(),
      page(),
      http.post(PUBLIC, () =>
        HttpResponse.json(
          ok({ target: { type: 'external_url', url: 'https://help.example.com/' } }),
        ),
      ),
    );
    const { user } = renderRoute(`/${owner.username}/r/contact`);

    await fillIn(user, 'Support');

    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith('https://help.example.com/');
    });
  });

  it('is "not found" for an unknown or switched-off form', async () => {
    server.use(
      signedOut(),
      http.get(PUBLIC, () =>
        HttpResponse.json(failure('NOT_FOUND', 'Form not found'), { status: 404 }),
      ),
    );

    renderRoute(`/${owner.username}/r/contact`);

    expect(
      await screen.findByRole('heading', { name: /can.t find that page/i }),
    ).toBeInTheDocument();
  });
});
