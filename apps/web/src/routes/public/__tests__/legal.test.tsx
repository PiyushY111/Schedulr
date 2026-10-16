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
    expect(screen.getByText('Your account:')).toBeVisible();
    for (const heading of ['Cookies and local storage', 'Who we share it with', 'Your rights'])
      expect(screen.getByRole('heading', { name: heading })).toBeVisible();
  });

  it('links each section from the table of contents', async () => {
    renderRoute('/privacy');

    const contents = within(await screen.findByRole('navigation', { name: 'On this page' }));
    expect(contents.getByRole('link', { name: 'Your rights' })).toHaveAttribute('href', '#rights');
    expect(document.getElementById('rights')).not.toBeNull();
  });

  it('renders the terms at /terms', async () => {
    renderRoute('/terms');

    expect(await screen.findByRole('heading', { level: 1, name: 'Terms of use' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Your account' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Acceptable use' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Limitation of liability' })).toBeVisible();
  });

  it('has no axe violations on the terms', async () => {
    const { container } = renderRoute('/terms');
    await screen.findByRole('heading', { level: 1, name: 'Terms of use' });

    expect((await axe(container)).violations).toEqual([]);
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
