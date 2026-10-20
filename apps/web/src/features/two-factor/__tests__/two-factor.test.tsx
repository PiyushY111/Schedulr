import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { axe } from 'vitest-axe';

import { API, failure, ok, owner } from '../../../test/fixtures.ts';
import { renderRoute } from '../../../test/render.tsx';
import { server, signedOut } from '../../../test/server.ts';
import { shouldNudge } from '../nudge.ts';

const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
const CODES = Array.from({ length: 10 }, (_, index) => `abcd-efgh-${String(index + 2)}a`);
const DAY_MS = 86_400_000;

function serveSetup() {
  const enableBodies: unknown[] = [];
  server.use(
    http.post(`${API}/auth/2fa/setup`, () =>
      HttpResponse.json(
        ok({
          otpauthUri: `otpauth://totp/Schedulr:jane%40example.com?secret=${SECRET}`,
          secret: SECRET,
          qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        }),
      ),
    ),
    http.post(`${API}/auth/2fa/enable`, async ({ request }) => {
      enableBodies.push(await request.json());
      return HttpResponse.json(
        ok({ me: { ...owner, twoFactorEnabled: true }, recoveryCodes: CODES }),
      );
    }),
    http.get(`${API}/me/sessions`, () => HttpResponse.json(ok([]))),
  );
  return enableBodies;
}

describe('Settings → Security: turning 2FA on', () => {
  it('shows the QR code and the key in fours, accepts a pasted code with spaces', async () => {
    const sent = serveSetup();
    const { user } = renderRoute('/app/settings/security');

    await user.click(await screen.findByRole('button', { name: 'Turn on two-factor sign-in' }));
    const dialog = await screen.findByRole('dialog', { name: 'Turn on two-factor sign-in' });
    expect(within(dialog).getByRole('img', { name: /QR code/ })).toHaveAttribute(
      'src',
      expect.stringMatching(/^data:image\/svg\+xml/),
    );
    expect(within(dialog).getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    const field = within(dialog).getByLabelText('Code from your authenticator app');
    expect(field).toHaveAttribute('autocomplete', 'one-time-code');
    expect(field).toHaveAttribute('inputmode', 'numeric');
    await user.click(field);
    await user.paste('123 456');
    await user.click(within(dialog).getByRole('button', { name: 'Turn on' }));

    await screen.findByRole('dialog', { name: 'Save your recovery codes' });
    expect(sent).toEqual([{ code: '123 456' }]);
  });

  it('keeps the recovery codes open until "I\'ve saved these" is ticked', async () => {
    serveSetup();
    const { user } = renderRoute('/app/settings/security');
    await user.click(await screen.findByRole('button', { name: 'Turn on two-factor sign-in' }));
    const setup = await screen.findByRole('dialog', { name: 'Turn on two-factor sign-in' });
    await user.type(within(setup).getByLabelText('Code from your authenticator app'), '123456');
    await user.click(within(setup).getByRole('button', { name: 'Turn on' }));

    const dialog = await screen.findByRole('dialog', { name: 'Save your recovery codes' });
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(10);
    const done = within(dialog).getByRole('button', { name: 'Done' });
    expect(done).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Save your recovery codes' })).toBeInTheDocument();
    expect((await axe(dialog)).violations).toEqual([]);

    await user.click(within(dialog).getByRole('checkbox', { name: /saved these codes/ }));
    await user.click(done);

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('shows the status when 2FA is on', async () => {
    server.use(
      http.get(`${API}/me/sessions`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/auth/2fa`, () =>
        HttpResponse.json(
          ok({ enabled: true, enabledAt: '2026-10-05T10:00:00.000Z', recoveryCodesLeft: 7 }),
        ),
      ),
    );
    renderRoute('/app/settings/security');

    expect(await screen.findByText(/7 of 10 recovery codes left/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New recovery codes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeInTheDocument();
  });
});

describe('the sign-in code step', () => {
  it('sends a password sign-in with 2FA on to the code page, then on to where it was going', async () => {
    server.use(
      signedOut(),
      http.post(`${API}/auth/login`, () => HttpResponse.json(ok({ next: 'two-factor' }))),
      http.post(`${API}/auth/2fa/verify`, () => HttpResponse.json(ok({ me: owner }))),
    );
    const { user, router } = renderRoute('/auth/login?next=%2Fapp%2Fbookings');

    await user.type(await screen.findByLabelText('Email'), 'jane@example.com');
    await user.type(screen.getByLabelText('Password'), 'violet-teapot-orbit-42');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('heading', { name: 'Two-factor sign-in' });
    expect(router.state.location.search).toBe('?next=%2Fapp%2Fbookings');
    server.use(http.get(`${API}/auth/me`, () => HttpResponse.json(ok({ me: owner }))));
    await user.type(screen.getByLabelText('Code from your authenticator app'), '123456');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/bookings');
    });
  });

  it('takes a recovery code instead', async () => {
    let body: unknown;
    server.use(
      signedOut(),
      http.post(`${API}/auth/2fa/verify`, async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(ok({ me: owner }));
      }),
    );
    const { user } = renderRoute('/auth/2fa?next=%2Fapp');

    await user.click(await screen.findByRole('button', { name: 'Use a recovery code instead' }));
    await user.type(screen.getByLabelText('Recovery code'), 'abcd-efgh-23');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => {
      expect(body).toEqual({ recoveryCode: 'abcd-efgh-23' });
    });
  });

  it("suggests checking the phone's clock after repeated wrong codes", async () => {
    server.use(
      signedOut(),
      http.post(`${API}/auth/2fa/verify`, () =>
        HttpResponse.json(
          failure('TWO_FACTOR_INVALID', 'That code is not right', {
            attemptsLeft: 3,
            checkClock: true,
          }),
          { status: 401 },
        ),
      ),
    );
    const { user, container } = renderRoute('/auth/2fa');

    await user.type(await screen.findByLabelText('Code from your authenticator app'), '000000');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(
      await screen.findByText(/Check that your phone's time is set automatically/),
    ).toBeVisible();
    expect((await axe(container)).violations).toEqual([]);
  });

  it('goes back to the login when the sign-in expired', async () => {
    server.use(
      signedOut(),
      http.post(`${API}/auth/2fa/verify`, () =>
        HttpResponse.json(failure('TWO_FACTOR_CHALLENGE_EXPIRED', 'Sign in again'), {
          status: 401,
        }),
      ),
    );
    const { user, router } = renderRoute('/auth/2fa?next=%2Fapp%2Fbookings');

    await user.type(await screen.findByLabelText('Code from your authenticator app'), '123456');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/auth/login');
    });
    expect(await screen.findByText(/sign-in expired before the code was entered/)).toBeVisible();
  });
});

describe('step-up before a sensitive change', () => {
  it('asks for a code (not the password) and retries the change', async () => {
    let attempts = 0;
    let stepUpBody: unknown;
    server.use(
      http.get(`${API}/me/sessions`, () => HttpResponse.json(ok([]))),
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json(ok({ me: { ...owner, twoFactorEnabled: true } })),
      ),
      http.get(`${API}/auth/2fa`, () =>
        HttpResponse.json(ok({ enabled: true, enabledAt: null, recoveryCodesLeft: 10 })),
      ),
      http.post(`${API}/auth/2fa/recovery-codes`, () => {
        attempts += 1;
        return attempts === 1
          ? HttpResponse.json(failure('STEP_UP_REQUIRED', 'Enter a code'), { status: 403 })
          : HttpResponse.json(ok({ recoveryCodes: CODES }));
      }),
      http.post(`${API}/auth/2fa/step-up`, async ({ request }) => {
        stepUpBody = await request.json();
        return HttpResponse.json(ok({ me: { ...owner, twoFactorEnabled: true } }), {
          headers: { 'X-CSRF-Token': 'fresh' },
        });
      }),
    );
    const { user } = renderRoute('/app/settings/security');

    await user.click(await screen.findByRole('button', { name: 'New recovery codes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm it’s you' });
    expect(within(dialog).queryByLabelText('Password')).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Code from your authenticator app'), '654321');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));

    await screen.findByRole('dialog', { name: 'Save your recovery codes' });
    expect(stepUpBody).toEqual({ code: '654321' });
    expect(attempts).toBe(2);
  });
});

describe('the dashboard nudge', () => {
  const at = Date.parse('2026-10-20T10:00:00Z');
  const created = (daysAgo: number) => new Date(at - daysAgo * DAY_MS).toISOString();

  it('waits a week, skips accounts with 2FA, and stays away 30 days after "Not now"', () => {
    expect(shouldNudge({ ...owner, createdAt: created(3) }, at, 0)).toBe(false);
    expect(shouldNudge({ ...owner, createdAt: created(8) }, at, 0)).toBe(true);
    expect(shouldNudge({ ...owner, createdAt: created(8), twoFactorEnabled: true }, at, 0)).toBe(
      false,
    );
    expect(shouldNudge({ ...owner, createdAt: created(60) }, at, at - 10 * DAY_MS)).toBe(false);
    expect(shouldNudge({ ...owner, createdAt: created(60) }, at, at - 31 * DAY_MS)).toBe(true);
  });

  it('links to Security and can be dismissed', async () => {
    window.localStorage.removeItem('two-factor-nudge-dismissed-at');
    server.use(
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json(ok({ me: { ...owner, createdAt: '2026-01-01T00:00:00.000Z' } })),
      ),
    );
    const { user } = renderRoute('/app');

    const nudge = await screen.findByRole('region', {
      name: 'Protect your account with two-factor sign-in',
    });
    expect(within(nudge).getByRole('link', { name: 'Turn it on' })).toHaveAttribute(
      'href',
      '/app/settings/security',
    );
    await user.click(within(nudge).getByRole('button', { name: 'Not now' }));

    expect(screen.queryByRole('region', { name: /two-factor/ })).not.toBeInTheDocument();
    expect(window.localStorage.getItem('two-factor-nudge-dismissed-at')).not.toBeNull();
  });
});
