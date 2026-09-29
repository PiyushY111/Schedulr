import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import { API } from '../../test/fixtures.ts';
import { renderRoute } from '../../test/render.tsx';
import { server, signedOut } from '../../test/server.ts';

const noOwnerYet = () =>
  http.get(`${API}/auth/setup-status`, () =>
    HttpResponse.json({ success: true, data: { ownerExists: false, googleEnabled: true } }),
  );

async function audit(path: string, heading: string | RegExp) {
  const { container } = renderRoute(path);
  await screen.findByRole('heading', { name: heading });
  const results = await axe(container);
  expect(results.violations).toEqual([]);
}

describe('Accessibility audits', () => {
  it.each([
    ['/auth/login', 'Welcome back'],
    ['/auth/forgot', 'Reset your password'],
    ['/auth/reset?token=t', 'Choose a new password'],
  ])('%s has no violations', async (path, heading) => {
    server.use(signedOut());
    await audit(path, heading);
  });

  it('signup has no violations', async () => {
    server.use(signedOut(), noOwnerYet());
    await audit('/auth/signup', 'Create the owner account');
  });

  it('verify has no violations', async () => {
    server.use(
      http.post(`${API}/auth/verify-email`, () =>
        HttpResponse.json(
          { success: false, error: { code: 'TOKEN_INVALID', message: 'x', requestId: 'r' } },
          { status: 400 },
        ),
      ),
    );
    await audit('/auth/verify?token=t', 'Verify your email');
  });

  it.each([
    ['/app', 'Dashboard'],
    ['/app/settings/profile', 'Profile'],
    ['/app/settings/preferences', 'Preferences'],
  ])('%s has no violations', async (path, heading) => {
    await audit(path, heading);
  });

  it('security settings have no violations', async () => {
    server.use(
      http.get(`${API}/me/sessions`, () => HttpResponse.json({ success: true, data: [] })),
    );
    await audit('/app/settings/security', 'Devices');
  });

  it('the public profile has no violations', async () => {
    await audit('/jane', 'Jane Doe');
  });
});
