import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderRoute } from '../../test/render.tsx';

const renderOwnerRoute = (path = '/app') => renderRoute(path);

describe('OwnerLayout responsive features', () => {
  it('renders skip link and main landmark', async () => {
    renderOwnerRoute('/app');
    const skipLink = await screen.findByText('Skip to main content');
    expect(skipLink).toBeInTheDocument();
    expect(skipLink).toHaveAttribute('href', '#main');

    const main = document.getElementById('main');
    expect(main).toBeInTheDocument();
  });

  it('renders desktop navigation sidebar', async () => {
    renderOwnerRoute('/app');
    const desktopNav = await screen.findByRole('navigation', { name: 'Owner navigation' });
    expect(desktopNav).toBeInTheDocument();

    const dashboardLink = screen.getByRole('link', { name: /Dashboard/i });
    expect(dashboardLink).toBeInTheDocument();
    expect(dashboardLink).toHaveAttribute('href', '/app');
  });

  it('opens mobile sheet drawer when clicking menu button', async () => {
    renderOwnerRoute('/app');
    const menuBtn = await screen.findByRole('button', { name: 'Open mobile menu' });
    expect(menuBtn).toBeInTheDocument();

    fireEvent.click(menuBtn);

    const mobileNav = await screen.findByRole('navigation', {
      name: 'Mobile owner navigation',
    });
    expect(mobileNav).toBeInTheDocument();
  });
});
