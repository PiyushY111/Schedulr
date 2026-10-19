import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';

import { WEB_URL } from './env.ts';
import { MAIL_TIMEOUT_MS, pickFirstTime } from './fixtures/booking-flow.ts';
import { findMessage, invitesTo, messagesTo, textOf } from './fixtures/mailpit.ts';
import { resetBookingLimits } from './fixtures/rate-limits.ts';
import { readSeed } from './fixtures/seed-owner.ts';

/**
 * Phase 12 M6: a booking request on the E2E stack, answered from the owner's email. Opening the
 * emailed link changes nothing; the button on its page approves, and only then does the invitee
 * get a confirmation with an invite.
 */

test.afterAll(resetBookingLimits);

async function inviteePage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ timezoneId: 'America/New_York' });
  return context.newPage();
}

/** Asks for the approval event's first time as `name`; ends on the "Request sent" page. */
async function requestFirstTime(page: Page, name: string, email: string) {
  const seed = readSeed();
  await page.goto(`/${seed.username}/${seed.approvalEventSlug}`);
  await expect(page.getByText(`Your request will be confirmed by ${seed.ownerName}`)).toBeVisible();
  await pickFirstTime(page);
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Book' }).click();
  await expect(page.getByRole('heading', { name: 'Request sent' })).toBeVisible();
}

const DECISION_LINK = /\/a\/[A-Za-z0-9_-]+/g;

/** The owner's "asks to book" email about `name` (later mail about them has no decision links). */
async function requestEmailText(name: string): Promise<string> {
  for (const message of await messagesTo(readSeed().email)) {
    const text = await textOf(message.ID);
    if (text.includes(name) && text.includes('/a/')) return text;
  }
  return '';
}

/** The approve or decline link from that email, which lists Approve before Decline. */
async function decisionLink(name: string, which: 'approve' | 'decline'): Promise<string> {
  let links: string[] = [];
  await expect
    .poll(
      async () => {
        links = [...new Set((await requestEmailText(name)).match(DECISION_LINK) ?? [])];
        return links.length;
      },
      { timeout: MAIL_TIMEOUT_MS },
    )
    .toBe(2);
  return `${WEB_URL}${links[which === 'approve' ? 0 : 1] ?? ''}`;
}

test('the owner approves a request from the email link; the invitee is confirmed', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'the approval journey runs on desktop');
  const run = randomUUID().slice(0, 8);
  const name = `Ria ${run}`;
  const email = `ria-${run}@example.test`;
  const invitee = await inviteePage(browser);

  await requestFirstTime(invitee, name, email);
  // A request is not a meeting yet: no invite goes out.
  await expect
    .poll(async () => (await messagesTo(email)).length, { timeout: MAIL_TIMEOUT_MS })
    .toBeGreaterThan(0);
  expect(await invitesTo(email)).toHaveLength(0);

  // The owner opens the emailed link in a separate browser (no session needed).
  const owner = await inviteePage(browser);
  const approve = await decisionLink(name, 'approve');
  await owner.goto(approve);
  await expect(owner.getByRole('heading', { name: `Approve ${name}?` })).toBeVisible();
  // Opening it again (as a mail scanner would) still shows the question.
  await owner.reload();
  await owner.getByRole('button', { name: 'Approve request' }).click();
  await expect(owner.getByRole('heading', { name: 'This request is approved' })).toBeVisible();

  // Now the invitee gets the confirmation, with an invite.
  await expect
    .poll(async () => (await invitesTo(email)).map((invite) => invite.method), {
      timeout: MAIL_TIMEOUT_MS,
    })
    .toContain('REQUEST');

  // One decision per request: its decline link now only says how it was decided.
  await owner.goto(await decisionLink(name, 'decline'));
  await expect(owner.getByRole('heading', { name: 'This request is approved' })).toBeVisible();
  await expect(owner.getByRole('button', { name: 'Decline request' })).toHaveCount(0);
});

test('a declined request frees the time and tells the invitee', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'the approval journey runs on desktop');
  const run = randomUUID().slice(0, 8);
  const name = `Dev ${run}`;
  const email = `dev-${run}@example.test`;
  const invitee = await inviteePage(browser);
  await requestFirstTime(invitee, name, email);

  const owner = await inviteePage(browser);
  await owner.goto(await decisionLink(name, 'decline'));
  await expect(owner.getByRole('heading', { name: `Decline ${name}?` })).toBeVisible();
  await owner.getByLabel(/Note to/).fill('Fully booked that week');
  await owner.getByRole('button', { name: 'Decline request' }).click();
  await expect(owner.getByRole('heading', { name: 'This request was declined' })).toBeVisible();

  await expect
    .poll(async () => (await findMessage(email, 'Fully booked that week')) !== undefined, {
      timeout: MAIL_TIMEOUT_MS,
    })
    .toBe(true);
  expect(await invitesTo(email)).toHaveLength(0);
});
