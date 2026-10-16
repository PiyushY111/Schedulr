import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import { renderRoute } from '../../../test/render.tsx';

/** Phase 8 M10: the privacy policy and terms, linked from every public page. */
describe('legal pages', () => {
  it('renders the privacy policy at /privacy, not a profile called "privacy"', async () => {
    renderRoute('/privacy');

    expect(await screen.findByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'What we collect' })).toBeVisible();
    // Required for Google OAuth verification (Google API Services User Data Policy).
    expect(screen.getByText(/Limited Use requirements/)).toBeVisible();
    // Multi-user: account holders are covered as well as invitees.
    expect(screen.getByText(/When you create an account:/)).toBeVisible();
  });

  it('renders the terms at /terms', async () => {
    renderRoute('/terms');

    expect(await screen.findByRole('heading', { level: 1, name: 'Terms of use' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Your account' })).toBeVisible();
  });

  it('links both pages from the public footer', async () => {
    renderRoute('/terms');

    const footer = await screen.findByRole('contentinfo');
    expect(within(footer).getByRole('link', { name: 'Privacy' })).toHaveAttribute(
      'href',
      '/privacy',
    );
    expect(within(footer).getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
  });

  it('has no axe violations', async () => {
    const { container } = renderRoute('/privacy');
    await screen.findByRole('heading', { level: 1, name: 'Privacy policy' });

    expect((await axe(container)).violations).toEqual([]);
  });
});
