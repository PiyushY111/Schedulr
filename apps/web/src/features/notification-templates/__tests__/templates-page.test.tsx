import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import { TEMPLATE_SLOTS } from '@scheduler/shared';
import type {
  NotificationTemplateView,
  TemplatePreview,
  TemplatePreviewRequest,
  TemplatesOverview,
} from '@scheduler/shared';

import { API, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

const OVERVIEW_PATH = '/app/settings/notifications';
const EDITOR_PATH = '/app/settings/notifications/templates/BOOKING_CONFIRMED/INVITEE';

const stored: NotificationTemplateView = {
  id: 'tpl-1',
  trigger: 'BOOKING_CONFIRMED',
  audience: 'INVITEE',
  eventTypeId: null,
  subject: 'Saved subject',
  body: 'Saved body',
  updatedAt: '2026-10-01T12:00:00.000Z',
};

function overviewWith(global: NotificationTemplateView | null = null): TemplatesOverview {
  return {
    items: TEMPLATE_SLOTS.map((slot, index) => ({
      ...slot,
      global: index === 0 ? global : null,
      eventOverrides: index === 2 ? 2 : 0,
      lastFallbackAt: index === 3 ? '2026-10-10T08:00:00.000Z' : null,
    })),
    eventTemplates: [],
  };
}

const rendered = (subject: string): TemplatePreview => ({
  rendered: { subject, html: `<p>${subject}</p>`, text: subject },
  issues: [],
});

interface Captured {
  previews: TemplatePreviewRequest[];
  saves: unknown[];
  resets: number;
}

function serve({
  global = null as NotificationTemplateView | null,
  preview = (request: TemplatePreviewRequest): TemplatePreview => rendered(request.subject),
  save = (body: unknown) => HttpResponse.json(ok({ ...stored, ...(body as object) })) as Response,
} = {}) {
  const captured: Captured = { previews: [], saves: [], resets: 0 };
  let current = global;
  server.use(
    http.get(`${API}/notification-templates`, () => HttpResponse.json(ok(overviewWith(current)))),
    http.get(`${API}/notification-templates/defaults/:trigger/:audience`, () =>
      HttpResponse.json(
        ok({
          trigger: 'BOOKING_CONFIRMED',
          audience: 'INVITEE',
          subject: 'Confirmed: {{ event.title }}',
          body: 'Hi {{ invitee.first_name }}',
        }),
      ),
    ),
    http.get(`${API}/notification-templates/variables/:trigger`, () =>
      HttpResponse.json(
        ok([
          { name: 'invitee.name', kind: 'text', description: 'The invitee’s full name' },
          { name: 'booking.manage_url', kind: 'url', description: 'Manage link' },
        ]),
      ),
    ),
    http.post(`${API}/notification-templates/preview`, async ({ request }) => {
      const body = (await request.json()) as TemplatePreviewRequest;
      captured.previews.push(body);
      return HttpResponse.json(ok(preview(body)));
    }),
    http.put(`${API}/notification-templates/:trigger/:audience`, async ({ request }) => {
      const body = await request.json();
      captured.saves.push(body);
      const response = save(body);
      if (response.ok) current = { ...stored, ...(body as object) };
      return response;
    }),
    http.delete(`${API}/notification-templates/:trigger/:audience`, () => {
      captured.resets += 1;
      current = null;
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return captured;
}

describe('Settings → Notifications → Email templates', () => {
  it('lists every email with whether it uses the default or your wording', async () => {
    serve({ global: stored });
    renderRoute(OVERVIEW_PATH);

    const table = await screen.findByRole('table', { name: 'Email templates' });
    const rows = within(table).getAllByRole('row').slice(1);
    const row = (i: number) => {
      const found = rows[i];
      if (found === undefined) throw new Error(`no row ${String(i)}`);
      return found;
    };

    expect(rows).toHaveLength(10);
    expect(within(row(0)).getByText('Customized')).toBeInTheDocument();
    expect(within(row(1)).getByText('Default')).toBeInTheDocument();
    expect(within(row(2)).getByText('Customized for 2 events')).toBeInTheDocument();
    expect(within(row(3)).getByText(/could not be used/i)).toBeInTheDocument();
    expect(
      within(row(0)).getByRole('link', {
        name: /edit booking confirmed to the invitee/i,
      }),
    ).toHaveAttribute('href', EDITOR_PATH);
  });

  it('has no accessibility violations', async () => {
    serve();
    const { container } = renderRoute(OVERVIEW_PATH);
    await screen.findByRole('table', { name: 'Email templates' });

    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('Template editor', () => {
  it('starts from the built-in wording and previews it in a sandboxed frame', async () => {
    serve();
    renderRoute(EDITOR_PATH);

    expect(await screen.findByLabelText('Subject')).toHaveValue('Confirmed: {{ event.title }}');
    expect(screen.getByLabelText('Body')).toHaveValue('Hi {{ invitee.first_name }}');
    const frame = await screen.findByTitle('Email preview');
    expect(frame).toHaveAttribute('sandbox', '');
    await waitFor(() => {
      expect(frame.getAttribute('srcdoc')).toContain('Confirmed: {{ event.title }}');
    });
  });

  it('updates the preview after typing stops', async () => {
    const captured = serve();
    const { user } = renderRoute(EDITOR_PATH);
    const subject = await screen.findByLabelText('Subject');

    await user.clear(subject);
    await user.type(subject, 'New words');

    await waitFor(() => {
      expect(captured.previews.at(-1)?.subject).toBe('New words');
    });
    await waitFor(() => {
      expect(screen.getByTitle('Email preview').getAttribute('srcdoc')).toContain('New words');
    });
  });

  it('announces template issues with their position', async () => {
    serve({
      preview: () => ({
        rendered: null,
        issues: [
          {
            field: 'body',
            code: 'unknown_variable',
            message: 'nope is not available in this email',
            line: 2,
            column: 5,
          },
        ],
      }),
    });
    renderRoute(EDITOR_PATH);

    const status = await screen.findByRole('status', { name: 'Template problems' });
    await waitFor(() => {
      expect(status).toHaveTextContent('Line 2, column 5: nope is not available in this email');
    });
  });

  it('inserts a variable at the cursor', async () => {
    serve();
    const { user } = renderRoute(EDITOR_PATH);
    const body = await screen.findByLabelText('Body');

    await user.clear(body);
    await user.type(body, 'Dear ');
    await user.click(screen.getByRole('button', { name: 'Insert invitee.name' }));

    expect(body).toHaveValue('Dear {{ invitee.name }}');
  });

  it('saves exactly what was typed and shows server issues if it is refused', async () => {
    const captured = serve({
      save: () =>
        HttpResponse.json(
          failure('VALIDATION_FAILED', 'The template has problems', {
            issues: [
              { field: 'subject', code: 'x', message: 'Subject is wrong', line: 1, column: 3 },
            ],
          }),
          { status: 400 },
        ),
    });
    const { user } = renderRoute(EDITOR_PATH);
    await screen.findByLabelText('Subject');

    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(captured.saves).toEqual([
        { subject: 'Confirmed: {{ event.title }}', body: 'Hi {{ invitee.first_name }}' },
      ]);
    });
    expect(await screen.findByText('Column 3: Subject is wrong')).toBeInTheDocument();
  });

  it('resets to the default after confirming, using the keyboard only', async () => {
    const captured = serve({ global: stored });
    const { user } = renderRoute(EDITOR_PATH);
    expect(await screen.findByLabelText('Subject')).toHaveValue('Saved subject');

    screen.getByRole('button', { name: 'Reset to default' }).focus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('alertdialog');
    within(dialog).getByRole('button', { name: 'Reset' }).focus();
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(captured.resets).toBe(1);
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Subject')).toHaveValue('Confirmed: {{ event.title }}');
    });
  });

  it('asks before leaving with unsaved changes', async () => {
    serve();
    const { user, router } = renderRoute(EDITOR_PATH);
    await user.type(await screen.findByLabelText('Subject'), '!');

    await user.click(screen.getByRole('link', { name: 'All email templates' }));

    const dialog = await screen.findByRole('alertdialog', { name: 'Discard your changes?' });
    expect(router.state.location.pathname).toBe(EDITOR_PATH.split('?')[0]);
    await user.click(within(dialog).getByRole('button', { name: 'Discard' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(OVERVIEW_PATH);
    });
  });

  it('has no accessibility violations', async () => {
    serve();
    const { container } = renderRoute(EDITOR_PATH);
    await screen.findByTitle('Email preview');

    // jsdom cannot message into the sandboxed frame; the frame element itself is still checked.
    expect((await axe(container, { iframes: false })).violations).toEqual([]);
  });
});
