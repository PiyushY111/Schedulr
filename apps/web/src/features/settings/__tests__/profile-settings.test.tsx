import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API, failure, owner } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';
describe('profile settings', () => {
  it('saves only the changed fields and confirms', async () => {
    let body: unknown;
    server.use(
      http.patch(`${API}/me/profile`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({ success: true, data: { me: { ...owner, name: 'Jane Q' } } });
      }),
    );
    const { user } = renderRoute('/app/settings/profile');
    const name = await screen.findByLabelText('Name');
    const save = screen.getByRole('button', { name: 'Save profile' });
    expect(save).toBeDisabled();

    await user.clear(name);
    await user.type(name, 'Jane Q');
    await user.click(save);

    expect(await screen.findByText('Profile saved')).toBeInTheDocument();
    expect(body).toEqual({ name: 'Jane Q' });
  });

  it('counts bio characters', async () => {
    const { user } = renderRoute('/app/settings/profile');
    const bio = await screen.findByLabelText('Bio');

    await user.clear(bio);
    await user.type(bio, 'Hello');

    expect(screen.getByText('5 / 500')).toBeInTheDocument();
  });

  it('asks the server once after typing stops, and shows its answer', async () => {
    const checked: string[] = [];
    server.use(
      http.get(`${API}/users/username-availability`, ({ request }) => {
        const username = new URL(request.url).searchParams.get('username') ?? '';
        checked.push(username);
        return HttpResponse.json({ success: true, data: { available: false, reason: 'taken' } });
      }),
    );
    const { user } = renderRoute('/app/settings/profile');
    const username = await screen.findByLabelText('Username');

    await user.clear(username);
    await user.type(username, 'someone-else');

    expect(await screen.findByText('That name is taken')).toBeInTheDocument();
    expect(checked).toEqual(['someone-else']);
    expect(screen.getByText(`${window.location.origin}/someone-else`)).toBeInTheDocument();
  });

  it('explains a reserved name at once, without asking the server', async () => {
    const { user } = renderRoute('/app/settings/profile');
    const username = await screen.findByLabelText('Username');

    await user.clear(username);
    await user.type(username, 'settings');

    expect(await screen.findByText('That name is reserved')).toBeInTheDocument();
  });

  it('shows USERNAME_TAKEN from the server on the username field', async () => {
    server.use(
      http.get(`${API}/users/username-availability`, () =>
        HttpResponse.json({ success: true, data: { available: true } }),
      ),
      http.patch(`${API}/me/profile`, () =>
        HttpResponse.json(failure('USERNAME_TAKEN', 'taken', { reason: 'taken' }), { status: 409 }),
      ),
    );
    const { user } = renderRoute('/app/settings/profile');
    const username = await screen.findByLabelText('Username');

    await user.clear(username);
    await user.type(username, 'someone');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Username')).toHaveAccessibleDescription(/taken/i);
    });
  });
});

describe('avatar uploader', () => {
  const file = (bytes: number, type = 'image/png') =>
    new File([new Uint8Array(bytes)], 'me.png', { type });

  it('refuses a file over 5 MB before uploading anything', async () => {
    const { user } = renderRoute('/app/settings/profile');

    await user.upload(await screen.findByLabelText('Upload a photo'), file(6 * 1024 * 1024));

    expect(await screen.findByRole('alert')).toHaveTextContent('at most 5 MB');
  });

  it('sends the photo to the API as the request body and shows the result', async () => {
    let received: { type: string | null; size: number } | undefined;
    server.use(
      http.put(`${API}/me/avatar`, async ({ request }) => {
        received = {
          type: request.headers.get('content-type'),
          size: (await request.arrayBuffer()).byteLength,
        };
        return HttpResponse.json({
          success: true,
          data: { me: { ...owner, avatarUrl: `${API}/public/avatars/u/a.webp` } },
        });
      }),
    );
    const { user } = renderRoute('/app/settings/profile');

    await user.upload(await screen.findByLabelText('Upload a photo'), file(1_000));

    expect(await screen.findByText('Photo updated')).toBeInTheDocument();
    expect(received).toEqual({ type: 'image/png', size: 1_000 });
  });

  it('explains a refused photo', async () => {
    server.use(
      http.put(`${API}/me/avatar`, () =>
        HttpResponse.json(
          failure(
            'UNSUPPORTED_MEDIA',
            'Use a JPG, PNG or WebP image of at least 128×128 px and at most 5 MB',
          ),
          { status: 400 },
        ),
      ),
    );
    const { user } = renderRoute('/app/settings/profile');

    await user.upload(await screen.findByLabelText('Upload a photo'), file(1_000));

    expect(await screen.findByRole('alert')).toHaveTextContent('at least 128×128');
  });
});
