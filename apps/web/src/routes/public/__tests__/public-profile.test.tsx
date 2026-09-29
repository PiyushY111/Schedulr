import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';

import { API, janePublic } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server } from '../../../test/server.ts';

describe('public profile /:username', () => {
  it('shows the owner and sets the page title', async () => {
    renderRoute('/jane');

    expect(await screen.findByRole('heading', { level: 1, name: 'Jane Doe' })).toBeInTheDocument();
    expect(screen.getByText('@jane')).toBeInTheDocument();
    expect(screen.getByText('I schedule things.')).toBeInTheDocument();
    await waitFor(() => {
      expect(document.title).toBe('Jane Doe');
    });
  });

  it('shows markup in the bio as text, never as HTML', async () => {
    server.use(
      http.get(`${API}/public/users/jane`, () =>
        HttpResponse.json({ success: true, data: { ...janePublic, bio: '<b>bold</b>\nline two' } }),
      ),
    );
    renderRoute('/jane');

    const bio = await screen.findByText(/<b>bold<\/b>/);
    expect(bio.querySelector('b')).toBeNull();
  });

  it.each(['/nobody', '/admin'])('shows a 404 for %s', async (path) => {
    renderRoute(path);

    expect(await screen.findByText('404 - Page Not Found')).toBeInTheDocument();
  });
});
