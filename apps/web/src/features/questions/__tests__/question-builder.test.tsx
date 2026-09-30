import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import type { QuestionsBody, QuestionView } from '@scheduler/shared';

import { API, defaultSettings, eventTypeFixture, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

const saved = (n: number, label: string, extra: Partial<QuestionView> = {}): QuestionView => ({
  id: `00000000-0000-4000-9000-00000000000${String(n)}`,
  type: 'SHORT_TEXT',
  label,
  helpText: null,
  options: [],
  required: false,
  position: n,
  ...extra,
});

const COMPANY = saved(1, 'Company', { required: true });
const ROLE = saved(2, 'Role');

async function open(questions: QuestionView[] = [COMPANY, ROLE]) {
  const eventType = eventTypeFixture({ title: 'Intro', slug: 'intro' });
  const puts: QuestionsBody[] = [];
  server.use(
    http.get(`${API}/event-types/${eventType.id}`, () =>
      HttpResponse.json(ok({ ...eventType, settings: defaultSettings })),
    ),
    http.get(`${API}/event-types/${eventType.id}/settings`, () =>
      HttpResponse.json(ok(defaultSettings)),
    ),
    http.get(`${API}/schedules`, () => HttpResponse.json(ok([]))),
    http.get(`${API}/event-types/${eventType.id}/questions`, () =>
      HttpResponse.json(ok(questions)),
    ),
    http.put(`${API}/event-types/${eventType.id}/questions`, async ({ request }) => {
      const body = (await request.json()) as QuestionsBody;
      puts.push(body);
      return HttpResponse.json(
        ok(
          body.questions.map((question, index) => ({
            ...question,
            id:
              question.id ?? `00000000-0000-4000-9000-0000000009${String(index).padStart(2, '0')}`,
            helpText: question.helpText ?? null,
            position: index,
          })),
        ),
      );
    }),
  );
  const view = renderRoute(`/app/event-types/${eventType.id}?tab=questions`);
  await screen.findByRole('button', { name: 'Add question' });
  return { ...view, puts };
}

const rows = () =>
  within(screen.getByRole('list', { name: 'Questions' }))
    .getAllByRole('listitem')
    .map((row) => row.querySelector('p')?.textContent);

describe('question builder (event editor → Questions)', () => {
  it('reorders with the keyboard and saves the list in the new order', async () => {
    const { user, puts } = await open();

    screen.getByRole('button', { name: 'Move Company down' }).focus();
    await user.keyboard('{Enter}');

    expect(rows()).toEqual(['Role', 'Company']);
    await user.click(screen.getByRole('button', { name: 'Save questions' }));

    await waitFor(() => {
      expect(puts).toHaveLength(1);
    });
    expect(puts[0]?.questions.map((question) => question.id)).toEqual([ROLE.id, COMPANY.id]);
    expect(await screen.findByRole('button', { name: 'Save questions' })).toBeDisabled();
  });

  it('adds a choice question, previews it, and saves it without an id', async () => {
    const { user, puts } = await open([]);

    await user.click(screen.getByRole('button', { name: 'Add question' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a question' });
    await user.selectOptions(within(dialog).getByLabelText('Answer type'), 'SINGLE_SELECT');
    await user.type(within(dialog).getByLabelText('Question'), 'Team size');
    await user.type(within(dialog).getByLabelText('Options (one per line)'), '1-10{Enter}11-50');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Required' }));
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));

    const preview = screen.getByRole('region', { name: 'Preview' });
    expect(within(preview).getByRole('radio', { name: '11-50' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Save questions' }));

    await waitFor(() => {
      expect(puts[0]).toEqual({
        questions: [
          {
            type: 'SINGLE_SELECT',
            label: 'Team size',
            helpText: null,
            options: ['1-10', '11-50'],
            required: true,
          },
        ],
      });
    });
  });

  it('checks each question with the shared schema before adding it', async () => {
    const { user } = await open([]);

    await user.click(screen.getByRole('button', { name: 'Add question' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Answer type'), 'MULTI_SELECT');
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));

    expect(within(dialog).getByLabelText('Question')).toHaveAccessibleDescription('Add a question');
    expect(within(dialog).getByLabelText('Question')).toHaveAttribute('aria-invalid', 'true');
    expect(within(dialog).getByLabelText('Options (one per line)')).toHaveAccessibleDescription(
      'Add at least one option',
    );
  });

  it('edits and deletes questions', async () => {
    const { user } = await open();

    await user.click(screen.getByRole('button', { name: 'Edit Role' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit question' });
    await user.clear(within(dialog).getByLabelText('Question'));
    await user.type(within(dialog).getByLabelText('Question'), 'Job title');
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Delete Company' }));

    expect(rows()).toEqual(['Job title']);
    expect(screen.getByRole('button', { name: 'Save questions' })).toBeEnabled();
  });

  it('asks before leaving with unsaved questions', async () => {
    const { user, router } = await open();
    await user.click(screen.getByRole('button', { name: 'Delete Role' }));

    const [availability] = screen.getAllByRole('link', { name: /Availability/ });
    if (!availability) throw new Error('no Availability link');
    await user.click(availability);

    const prompt = await screen.findByRole('alertdialog', {
      name: 'Leave without saving the questions?',
    });
    await user.click(within(prompt).getByRole('button', { name: 'Stay' }));
    expect(router.state.location.pathname).toMatch(/^\/app\/event-types\//);
    expect(rows()).toEqual(['Company']);
  });

  it('has no axe violations', async () => {
    const { container } = await open();

    expect((await axe(container)).violations).toEqual([]);
  });
});
