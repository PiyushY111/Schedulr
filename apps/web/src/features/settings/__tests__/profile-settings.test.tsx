import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { API, failure, owner } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';
import type * as StorageModule from '../storage-upload.ts';

const UPLOAD_URL = 'https://api.cloudinary.test/v1_1/demo/image/upload';

// jsdom cannot send multipart bodies (vitest's Blob shim throws), so the browser → storage
// request is replaced here; everything that talks to our API still goes through MSW.
const storage = vi.hoisted(() => ({
  calls: [] as string[],
  fail: false,
}));
vi.mock('../storage-upload.ts', async (importOriginal) => {
  const original = await importOriginal<typeof StorageModule>();
  return {
    ...original,
    postToStorage: (url: string, form: FormData) => {
      storage.calls.push(
        `upload:${url}:${form.get('public_id') as string}:${form.get('signature') as string}`,
      );
      if (storage.fail)
        return Promise.reject(new original.StorageError('The upload failed. Please try again.'));
      return Promise.resolve({ public_id: 'avatars/u/p', version: 42, signature: 'resp-sig' });
    },
  };
});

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

  it('signs, uploads straight to storage, then completes — in that order', async () => {
    storage.calls = [];
    storage.fail = false;
    const calls = storage.calls;
    server.use(
      http.post(`${API}/me/avatar/signature`, () => {
        calls.push('signature');
        return HttpResponse.json({
          success: true,
          data: {
            cloudName: 'demo',
            apiKey: 'key',
            timestamp: 1,
            signature: 'sig',
            publicId: 'avatars/u/p',
            allowedFormats: 'jpg,png,webp',
            overwrite: false,
            uploadUrl: UPLOAD_URL,
          },
        });
      }),
      http.post(`${API}/me/avatar/complete`, async ({ request }) => {
        calls.push(`complete:${JSON.stringify(await request.json())}`);
        return HttpResponse.json({
          success: true,
          data: { me: { ...owner, avatarUrl: 'https://res.cloudinary.test/a.webp' } },
        });
      }),
    );
    const { user } = renderRoute('/app/settings/profile');

    await user.upload(await screen.findByLabelText('Upload a photo'), file(1_000));

    expect(await screen.findByText('Photo updated')).toBeInTheDocument();
    expect(calls).toEqual([
      'signature',
      `upload:${UPLOAD_URL}:avatars/u/p:sig`,
      'complete:{"publicId":"avatars/u/p","version":42,"signature":"resp-sig"}',
    ]);
  });

  it('explains a storage failure', async () => {
    server.use(
      http.post(`${API}/me/avatar/signature`, () =>
        HttpResponse.json({
          success: true,
          data: {
            uploadUrl: UPLOAD_URL,
            apiKey: 'k',
            timestamp: 1,
            signature: 's',
            publicId: 'p',
            allowedFormats: 'png',
            overwrite: false,
            cloudName: 'demo',
          },
        }),
      ),
    );
    storage.fail = true;
    const { user } = renderRoute('/app/settings/profile');

    await user.upload(await screen.findByLabelText('Upload a photo'), file(1_000));

    expect(await screen.findByRole('alert')).toHaveTextContent('The upload failed');
  });
});
