import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../lib/api-client.ts';
import { RouteError } from '../route-error.tsx';

function ErrorThrower({ error }: { error: unknown }): never {
  throw error;
}

function renderErrorRoute(error: unknown, path = '/app') {
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: <ErrorThrower error={error} />,
        errorElement: <RouteError />,
      },
    ],
    { initialEntries: [path] },
  );

  return render(<RouterProvider router={router} />);
}

describe('RouteError boundary component', () => {
  it('offers "Try again", which reloads the page (Phase 8 M10)', async () => {
    const reload = vi.fn();
    // jsdom's location.reload cannot be spied on; the boundary only needs reload().
    vi.stubGlobal('location', { href: window.location.href, reload });
    renderErrorRoute(new Error('Critical runtime fault'), '/alice/30min');

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(reload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it('renders generic Error message', () => {
    renderErrorRoute(new Error('Critical runtime fault'));
    expect(screen.getByText('Something went wrong')).toBeInTheDocument();
    expect(screen.getByText('Critical runtime fault')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Back to Dashboard/i })).toBeInTheDocument();
  });

  it('hides the dashboard link when an error happens on a public page', () => {
    renderErrorRoute(new Error('Critical runtime fault'), '/alice/30min');
    expect(screen.getByText('Critical runtime fault')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Back to Dashboard/i })).not.toBeInTheDocument();
  });

  it('renders ApiError with status, code, and requestId', () => {
    const apiError = new ApiError({
      message: 'Booking slot is no longer available',
      code: 'SLOT_UNAVAILABLE',
      status: 409,
      requestId: 'req-booking-trace-456',
    });

    renderErrorRoute(apiError);
    expect(screen.getByText('API Error (409)')).toBeInTheDocument();
    expect(screen.getByText('Booking slot is no longer available')).toBeInTheDocument();
    expect(screen.getByText(/Error Code: SLOT_UNAVAILABLE/)).toBeInTheDocument();
    expect(screen.getByText(/Request ID: req-booking-trace-456/)).toBeInTheDocument();
  });

  it('renders RouteError for 404 route error response', async () => {
    const router = createMemoryRouter(
      [
        {
          path: '/',
          loader: () => {
            // React Router's contract: loaders throw a Response to signal HTTP errors.
            // eslint-disable-next-line @typescript-eslint/only-throw-error
            throw new Response(null, {
              status: 404,
              statusText: 'Not Found',
            });
          },
          element: <div>Never rendered</div>,
          errorElement: <RouteError />,
        },
      ],
      { initialEntries: ['/'] },
    );

    render(<RouterProvider router={router} />);
    expect(await screen.findByText('404 Not Found')).toBeInTheDocument();
    expect(
      screen.getByText('The requested resource could not be found or loaded.'),
    ).toBeInTheDocument();
  });
});
