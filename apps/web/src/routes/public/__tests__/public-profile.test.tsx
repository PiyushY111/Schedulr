import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import { API, janeProfilePage, ok } from '../../../test/fixtures.ts';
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

  it('lists the public event types, each linking to its booking page', async () => {
    renderRoute('/jane');

    const list = await screen.findByRole('list', { name: 'Event types' });
    const intro = within(list).getByRole('link', { name: /Intro call/ });
    expect(intro).toHaveAttribute('href', '/jane/intro');
    expect(intro).toHaveTextContent('30 or 60 min');
    expect(intro).toHaveTextContent('Google Meet');
    expect(within(list).getByRole('link', { name: /Deep dive/ })).toHaveAttribute(
      'href',
      '/jane/deep-dive',
    );
  });

  it('says so when there is nothing to book', async () => {
    server.use(
      http.get(`${API}/public/jane`, () =>
        HttpResponse.json(ok({ ...janeProfilePage, events: [] })),
      ),
    );
    renderRoute('/jane');

    expect(
      await screen.findByText('No events are open for booking right now.'),
    ).toBeInTheDocument();
  });

  it('shows a vacation banner with the message while the owner is away', async () => {
    server.use(
      http.get(`${API}/public/jane`, () =>
        HttpResponse.json(
          ok({ ...janeProfilePage, vacation: { until: '2026-10-20', message: 'Hiking!' } }),
        ),
      ),
    );
    renderRoute('/jane');

    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent('Jane Doe is away until Tuesday, October 20, 2026.');
    expect(banner).toHaveTextContent('Hiking!');
    expect(banner).toHaveTextContent('Bookings open again from Wednesday, October 21, 2026.');
    // The events stay listed: their pages show the first dates after the break.
    expect(screen.getByRole('list', { name: 'Event types' })).toBeInTheDocument();
  });

  it('shows no vacation banner otherwise', async () => {
    renderRoute('/jane');

    await screen.findByRole('list', { name: 'Event types' });
    expect(screen.queryByText(/is away until/)).not.toBeInTheDocument();
  });

  it('shows markup in the bio as text, never as HTML', async () => {
    server.use(
      http.get(`${API}/public/jane`, () =>
        HttpResponse.json(ok({ ...janeProfilePage, bio: '<b>bold</b>\nline two' })),
      ),
    );
    renderRoute('/jane');

    const bio = await screen.findByText(/<b>bold<\/b>/);
    expect(bio.querySelector('b')).toBeNull();
  });

  it.each(['/nobody', '/admin'])('shows a 404 for %s', async (path) => {
    renderRoute(path);

    expect(await screen.findByText('We can’t find that page')).toBeInTheDocument();
  });

  it('has no axe violations', async () => {
    const { container } = renderRoute('/jane');
    await screen.findByRole('list', { name: 'Event types' });

    expect((await axe(container)).violations).toEqual([]);
  });
});
