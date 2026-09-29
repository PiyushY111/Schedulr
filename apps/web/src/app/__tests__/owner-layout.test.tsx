import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { Providers } from '../providers.tsx';
import { routes } from '../router.tsx';

function renderOwnerRoute(initialEntry = '/app') {
  const router = createMemoryRouter(routes, {
    initialEntries: [initialEntry],
  });

  return render(
    <Providers>
      <RouterProvider router={router} />
    </Providers>,
  );
}

describe('OwnerLayout responsive features', () => {
  it('renders skip link and main landmark', () => {
    renderOwnerRoute('/app');
    const skipLink = screen.getByText('Skip to main content');
    expect(skipLink).toBeInTheDocument();
    expect(skipLink).toHaveAttribute('href', '#main');

    const main = document.getElementById('main');
    expect(main).toBeInTheDocument();
  });

  it('renders desktop navigation sidebar', () => {
    renderOwnerRoute('/app');
    const desktopNav = screen.getByRole('navigation', { name: 'Owner navigation' });
    expect(desktopNav).toBeInTheDocument();

    const dashboardLink = screen.getByRole('link', { name: /Dashboard/i });
    expect(dashboardLink).toBeInTheDocument();
    expect(dashboardLink).toHaveAttribute('href', '/app');
  });

  it('opens mobile sheet drawer when clicking menu button', async () => {
    renderOwnerRoute('/app');
    const menuBtn = screen.getByRole('button', { name: 'Open mobile menu' });
    expect(menuBtn).toBeInTheDocument();

    fireEvent.click(menuBtn);

    const mobileNav = await screen.findByRole('navigation', {
      name: 'Mobile owner navigation',
    });
    expect(mobileNav).toBeInTheDocument();
  });
});
