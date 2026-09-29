import { render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import { Providers } from '../providers.tsx';
import { routes } from '../router.tsx';

describe('Accessibility audits', () => {
  it('owner layout has no a11y violations', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/app'] });
    const { container } = render(
      <Providers>
        <RouterProvider router={router} />
      </Providers>,
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('auth layout has no a11y violations', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/auth/login'] });
    const { container } = render(
      <Providers>
        <RouterProvider router={router} />
      </Providers>,
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it('public profile layout has no a11y violations', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/alice'] });
    const { container } = render(
      <Providers>
        <RouterProvider router={router} />
      </Providers>,
    );
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });
});
