import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { WEB_URL } from './env.ts';
import { MAIL_TIMEOUT_MS } from './fixtures/booking-flow.ts';
import { withDb } from './fixtures/db.ts';
import { findMessage } from './fixtures/mailpit.ts';
import { signIn } from './fixtures/owner.ts';
import { readSeed } from './fixtures/seed-owner.ts';

/**
 * Phase 13 M7: the owner invites a co-host by email; the co-host accepts in their own browser,
 * connects their (fake) Google calendar, edits their availability, and cannot open the owner's
 * settings.
 */
const SYNC_TIMEOUT_MS = 30_000;
const CO_HOST_EMAIL = /^cohost-.*@example\.test$/;

/**
 * The fake Google is one account, and the app lets only one user connect a Google account
 * (`account_in_use`). Free it for the owner's calendar journey whatever happened here.
 */
test.afterAll(async () => {
  await withDb(async (prisma) => {
    const coHosts = await prisma.user.findMany({
      where: { role: 'CO_HOST' },
      select: { id: true, email: true },
    });
    const ids = coHosts.filter((user) => CO_HOST_EMAIL.test(user.email)).map((user) => user.id);
    await prisma.calendarConnection.deleteMany({ where: { userId: { in: ids } } });
  });
});

test('an invited co-host joins, connects a calendar and edits only their own hours', async ({
  page,
  browser,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'the team journey runs on desktop');
  const seed = readSeed();
  const run = randomUUID().slice(0, 8);
  const email = `cohost-${run}@example.test`;

  // 1. The owner sends the invite from Settings → Team.
  await signIn(page, seed.email, seed.password);
  await page.goto('/app/settings/team');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Name (optional)').fill(`Casey ${run}`);
  await page.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.getByText(`Invite sent to ${email}`)).toBeVisible();

  // 2. The invite email carries the link; the co-host accepts in a fresh browser.
  let link = '';
  await expect
    .poll(
      async () => {
        link =
          /\/auth\/invite\/[A-Za-z0-9_-]+/.exec(
            (await findMessage(email, '/invite/')) ?? '',
          )?.[0] ?? '';
        return link;
      },
      { timeout: MAIL_TIMEOUT_MS },
    )
    .not.toBe('');
  const coHost = await (await browser.newContext({ timezoneId: 'Asia/Kolkata' })).newPage();
  await coHost.goto(`${WEB_URL}${link}`);
  await expect(coHost.getByLabel('Email')).toHaveValue(email);
  await coHost.getByLabel('Name').fill(`Casey ${run}`);
  await coHost.getByLabel('Password', { exact: true }).fill(`a-long-passphrase-${run}`);
  await coHost.getByRole('button', { name: 'Accept invite' }).click();
  await expect(coHost).toHaveURL(/\/app/);

  // 3. They connect their own (fake) Google calendar.
  await coHost.goto('/app/integrations');
  const connect = coHost.getByRole('button', { name: 'Connect Google Calendar' });
  const connected = coHost.getByText('Connected').first();
  await expect(connect.or(connected).first()).toBeVisible();
  if (await connect.isVisible()) await connect.click();
  await expect(connected).toBeVisible({ timeout: SYNC_TIMEOUT_MS });

  // 4. They edit their own availability (the default schedule their account came with).
  await coHost.goto('/app/availability');
  const name = coHost.getByLabel('Name');
  await expect(name).toBeVisible();
  await name.fill(`Casey hours ${run}`);
  const save = coHost.getByRole('button', { name: 'Save details' });
  await save.click();
  // Saved: the form is clean again, and the name survives a reload.
  await expect(save).toBeDisabled();
  await coHost.reload();
  await expect(coHost.getByLabel('Name')).toHaveValue(`Casey hours ${run}`);

  // 5. The owner's settings are not theirs: the team page sends them back to availability.
  await coHost.goto('/app/settings/team');
  await expect(coHost).toHaveURL(/\/app\/availability/);
  await expect(coHost.getByRole('button', { name: 'Send invite' })).toHaveCount(0);
});
