import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';

import { WEB_URL } from './env.ts';
import { MAIL_TIMEOUT_MS, manageLinkFor, pickFirstTime } from './fixtures/booking-flow.ts';
import { findMessage } from './fixtures/mailpit.ts';
import { resetBookingLimits } from './fixtures/rate-limits.ts';
import { readSeed } from './fixtures/seed-owner.ts';

const ZONE = 'America/New_York';

/**
 * Phase 13 M7: a full time is waited for; when its booking is cancelled the worker offers it to
 * the first one waiting (email from Mailpit), who claims it from the link.
 */
test.afterAll(resetBookingLimits);

async function inviteePage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ timezoneId: ZONE });
  return context.newPage();
}

test('waiting for a full time, then claiming it once it frees up', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'the waitlist journey runs on desktop');
  const seed = readSeed();
  const run = randomUUID().slice(0, 8);
  const firstEmail = `ana-${run}@example.test`;
  const waiterEmail = `wes-${run}@example.test`;

  // 1. Ana books the first time of the day.
  const ana = await inviteePage(browser);
  await ana.goto(`/${seed.username}/${seed.waitlistEventSlug}`);
  const booked = (await pickFirstTime(ana)).trim();
  // The time's day in Ana's zone (her pick may have been that day's last free time).
  const slot = new URL(ana.url()).searchParams.get('slot') ?? '';
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date(slot));
  await ana.getByLabel('Name').fill(`Ana ${run}`);
  await ana.getByLabel('Email').fill(firstEmail);
  await ana.getByRole('button', { name: 'Book' }).click();
  await expect(ana.getByRole('heading', { name: 'You are scheduled' })).toBeVisible();

  // 2. Wes opens that day, sees the time as full and joins its waitlist.
  const wes = await inviteePage(browser);
  await wes.goto(`/${seed.username}/${seed.waitlistEventSlug}?date=${day}`);
  await wes.getByRole('button', { name: `Join the waitlist for ${booked}` }).click();
  await wes.getByLabel('Name').fill(`Wes ${run}`);
  await wes.getByLabel('Email').fill(waiterEmail);
  await wes.getByRole('button', { name: 'Join the waitlist' }).click();
  await expect(wes.getByText('You are first in line.')).toBeVisible();

  // 3. Ana cancels from her manage link: the time frees up.
  await ana.goto(await manageLinkFor(firstEmail));
  await ana.getByRole('button', { name: 'Cancel', exact: true }).click();
  await ana.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(ana.getByText('This booking is cancelled.')).toBeVisible();

  // 4. Wes gets the offer email with a 30-minute claim link, and books it.
  let claim = '';
  await expect
    .poll(
      async () => {
        claim =
          /\/w\/[A-Za-z0-9_-]+/.exec((await findMessage(waiterEmail, '/w/')) ?? '')?.[0] ?? '';
        return claim;
      },
      { timeout: MAIL_TIMEOUT_MS },
    )
    .not.toBe('');
  await wes.goto(`${WEB_URL}${claim}`);
  await expect(wes.getByRole('heading', { name: 'A time opened up' })).toBeVisible();
  await expect(wes.getByLabel('Email')).toHaveValue(waiterEmail);
  await wes.getByRole('button', { name: 'Book' }).click();
  await expect(wes.getByRole('heading', { name: 'You are scheduled' })).toBeVisible();
});
