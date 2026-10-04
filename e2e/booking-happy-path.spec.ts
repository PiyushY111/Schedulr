import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import ICAL from 'ical.js';

import {
  fillDetails,
  MAIL_TIMEOUT_MS,
  manageLinkFor,
  pickFirstTime,
} from './fixtures/booking-flow.ts';
import { messagesTo } from './fixtures/mailpit.ts';
import { readSeed } from './fixtures/seed-owner.ts';

test('an invitee books, reschedules and cancels; the owner sees it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the full journey runs on desktop');
  const seed = readSeed();
  // Unique per run: the Mailpit inbox may keep earlier runs' mail.
  const run = randomUUID().slice(0, 8);
  const name = `Ann ${run}`;
  const invitee = `ann-${run}@example.test`;

  // 2. Profile → event
  await page.goto(`/${seed.username}`);
  await page.getByRole('link', { name: new RegExp(seed.eventTitle) }).click();
  await expect(page.getByRole('heading', { level: 1, name: seed.eventTitle })).toBeVisible();

  // 3–4. Keyboard date pick, first time, form
  const booked = await pickFirstTime(page);
  await expect(page).toHaveURL(/\/book\?/);
  await fillDetails(page, name, invitee);

  // 5. Confirmation in the invitee's zone, and a parseable .ics
  await expect(page.getByRole('heading', { name: 'You are scheduled' })).toBeVisible();
  await expect(page.getByText(/America\/New_York/).first()).toBeVisible();
  await expect(
    page.getByText(new RegExp(booked.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).first(),
  ).toBeVisible();
  const icsHref = await page.getByRole('link', { name: 'Download .ics' }).getAttribute('href');
  const icsResponse = await page.request.get(icsHref ?? '');
  const ics: string = await icsResponse.text();
  const vevent = new ICAL.Component(ICAL.parse(ics) as unknown[]).getFirstSubcomponent('vevent');
  expect(String(vevent?.getFirstPropertyValue('uid'))).toMatch(/@/);

  // 6. Both emails went out
  await expect
    .poll(async () => (await messagesTo(seed.email)).some((mail) => mail.Subject.includes(name)), {
      timeout: MAIL_TIMEOUT_MS,
    })
    .toBe(true);
  const manage = await manageLinkFor(invitee);

  // 7. Reschedule from the email link
  await page.goto(manage);
  await page.getByRole('button', { name: 'Reschedule' }).click();
  await pickFirstTime(page);
  await expect(page.getByRole('heading', { name: 'Your booking was rescheduled' })).toBeVisible();

  // 8. Cancel with a reason (from the new booking's manage link)
  await page.getByRole('link', { name: 'Reschedule or cancel' }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByLabel(/Reason/).fill('Something came up');
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('This booking is cancelled.')).toBeVisible();

  // 9. The owner sees it under Cancelled, with the reason
  await page.goto('/auth/login');
  await page.getByLabel('Email', { exact: true }).fill(seed.email);
  await page.getByLabel('Password', { exact: true }).fill(seed.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app/);
  await page.goto('/app/bookings?tab=cancelled');
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.getByText('Cancellation reason: Something came up')).toBeVisible();
});

test('an invitee books on a phone', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the phone check runs on the mobile project');
  const seed = readSeed();

  await page.goto(`/${seed.username}`);
  await page.getByRole('link', { name: new RegExp(seed.eventTitle) }).click();
  await pickFirstTime(page);
  const run = randomUUID().slice(0, 8);
  await fillDetails(page, `Mo ${run}`, `mo-${run}@example.test`);

  await expect(page.getByRole('heading', { name: 'You are scheduled' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
