import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import type { VacationCreated } from '@scheduler/shared';

import { API, failure, ok } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

const CREATED: VacationCreated = {
  vacation: { id: 'v-1', startDate: '2030-01-10', endDate: '2030-01-12', message: 'Back soon' },
  bookingsInRange: [],
};

function serve(answer: () => Response) {
  const posts: unknown[] = [];
  server.use(
    http.post(`${API}/vacations`, async ({ request }) => {
      posts.push(await request.json());
      return answer();
    }),
  );
  return posts;
}

async function openDialog(answer: () => Response = () => HttpResponse.json(ok(CREATED))) {
  const posts = serve(answer);
  const view = renderRoute('/app');
  await view.user.click(await screen.findByRole('button', { name: 'Add vacation' }));
  const dialog = await screen.findByRole('dialog', { name: 'Add vacation' });
  return { ...view, dialog: within(dialog), dialogElement: dialog, posts };
}

async function fill(
  user: ReturnType<typeof renderRoute>['user'],
  dialog: ReturnType<typeof within>,
) {
  await user.clear(dialog.getByLabelText('First day off'));
  await user.type(dialog.getByLabelText('First day off'), '2030-01-10');
  await user.clear(dialog.getByLabelText('Last day off'));
  await user.type(dialog.getByLabelText('Last day off'), '2030-01-12');
  await user.type(dialog.getByLabelText(/Message on your booking page/), 'Back soon');
}

describe('vacation dialog', () => {
  it('sends the owner-local dates and the message, and counts characters', async () => {
    const { user, dialog, posts } = await openDialog();

    await fill(user, dialog);
    expect(dialog.getByText('9/280 characters')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Add vacation' }));

    await waitFor(() => {
      expect(posts).toEqual([
        { startDate: '2030-01-10', endDate: '2030-01-12', message: 'Back soon' },
      ]);
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('shows an overlapping range (409) inline', async () => {
    const { user, dialog } = await openDialog(() =>
      HttpResponse.json(failure('CONFLICT', 'This period overlaps another vacation'), {
        status: 409,
      }),
    );

    await fill(user, dialog);
    await user.click(dialog.getByRole('button', { name: 'Add vacation' }));

    expect(await dialog.findByRole('alert')).toHaveTextContent(
      'This period overlaps another vacation',
    );
  });

  it('refuses an end before the start with the schema message', async () => {
    const { user, dialog, posts } = await openDialog();

    await user.clear(dialog.getByLabelText('First day off'));
    await user.type(dialog.getByLabelText('First day off'), '2030-01-12');
    await user.clear(dialog.getByLabelText('Last day off'));
    await user.type(dialog.getByLabelText('Last day off'), '2030-01-10');
    await user.click(dialog.getByRole('button', { name: 'Add vacation' }));

    expect(await dialog.findByText('End on or after the start date')).toBeInTheDocument();
    expect(posts).toEqual([]);
  });

  it('warns about bookings that fall inside the new vacation', async () => {
    const { user, dialog } = await openDialog(() =>
      HttpResponse.json(
        ok({
          ...CREATED,
          bookingsInRange: [{ uid: 'bk_1', startUtc: '2030-01-11T04:30:00Z', title: 'Intro call' }],
        }),
      ),
    );

    await fill(user, dialog);
    await user.click(dialog.getByRole('button', { name: 'Add vacation' }));

    const added = await screen.findByRole('dialog', { name: 'Vacation added' });
    expect(within(added).getByText('1 existing booking falls in this period.')).toBeInTheDocument();
    // 04:30 UTC is 10:00 in Kolkata (the owner's zone, 24-hour format).
    expect(within(added).getByText(/Fri, Jan 11, 10:00/)).toBeInTheDocument();
    expect(within(added).getByText('Intro call')).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { dialogElement } = await openDialog();

    expect((await axe(dialogElement)).violations).toEqual([]);
  });
});

describe('vacation card', () => {
  it('lists upcoming vacations and deletes one after confirming', async () => {
    const deleted: string[] = [];
    server.use(
      http.get(`${API}/vacations`, () => HttpResponse.json(ok([CREATED.vacation]))),
      http.delete(`${API}/vacations/:id`, ({ params }) => {
        deleted.push(String(params.id));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderRoute('/app');

    expect(await screen.findByText('Back soon')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Delete vacation/ }));
    // DevClub UI ConfirmMorph: the row asks inline instead of opening a dialog.
    await user.click(
      within(await screen.findByRole('group', { name: 'Delete?' })).getByRole('button', {
        name: 'Delete',
      }),
    );

    await waitFor(() => {
      expect(deleted).toEqual(['v-1']);
    });
  });
});
