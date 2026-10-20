import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { createOwner } from '@scheduler/testing';

import { withDb } from './fixtures/db.ts';
import { freshTotp, totp, totpStep } from './fixtures/totp.ts';

/**
 * F01 exit journey: turn on two-factor sign-in with an authenticator app (the code is computed
 * here from the key the page shows), sign out, sign in with a code, then with a recovery code.
 * Its own account: the shared seed owner keeps signing in with a password only.
 */

async function passwordStep(page: Page, email: string, password: string) {
  await page.goto('/auth/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function logOut(page: Page) {
  await page.getByRole('button', { name: 'Log out' }).first().click();
  await expect(page).toHaveURL(/\/auth\/login/);
}

test('turn on 2FA → sign in with a code → sign in with a recovery code', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the 2FA journey runs on desktop');
  const run = randomUUID().slice(0, 8);
  const { user, password } = await withDb((prisma) =>
    createOwner(prisma, {
      name: 'Tara Twofactor',
      username: `tara-${run}`,
      email: `tara-${run}@example.test`,
    }),
  );

  // Turn it on from Settings → Security.
  await passwordStep(page, user.email, password);
  await expect(page).toHaveURL(/\/app/);
  await page.goto('/app/settings/security');
  await page.getByRole('button', { name: 'Turn on two-factor sign-in' }).click();
  const setup = page.getByRole('dialog', { name: 'Turn on two-factor sign-in' });
  await expect(setup.getByRole('img', { name: /QR code/ })).toBeVisible();
  await setup.getByText("Can't scan? Enter a key instead").click();
  const secret = ((await setup.locator('code').textContent()) ?? '').replace(/\s/g, '');
  expect(secret).toMatch(/^[A-Z2-7]{32}$/);
  const enabledStep = totpStep();
  await setup.getByLabel('Code from your authenticator app').fill(totp(secret, enabledStep));
  await setup.getByRole('button', { name: 'Turn on' }).click();

  const codesDialog = page.getByRole('dialog', { name: 'Save your recovery codes' });
  await expect(codesDialog.getByRole('listitem')).toHaveCount(10);
  const recoveryCode = (await codesDialog.getByRole('listitem').first().textContent()) ?? '';
  await expect(codesDialog.getByRole('button', { name: 'Done' })).toBeDisabled();
  await codesDialog.getByRole('checkbox', { name: /saved these codes/ }).check();
  await codesDialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('of 10 recovery codes left')).toBeVisible();

  // Sign out; signing in now asks for a code after the password.
  await logOut(page);
  await passwordStep(page, user.email, password);
  await expect(page).toHaveURL(/\/auth\/2fa/);
  await page
    .getByLabel('Code from your authenticator app')
    .fill(await freshTotp(secret, enabledStep));
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/app/);

  // And once more with a recovery code instead of the phone.
  await logOut(page);
  await passwordStep(page, user.email, password);
  await page.getByRole('button', { name: 'Use a recovery code instead' }).click();
  await page.getByLabel('Recovery code').fill(recoveryCode);
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/app/);
  await page.goto('/app/settings/security');
  await expect(page.getByText('9 of 10 recovery codes left')).toBeVisible();
});
