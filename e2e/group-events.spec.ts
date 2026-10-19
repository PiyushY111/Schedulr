import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';

import { manageLinkFor, pickFirstTime } from './fixtures/booking-flow.ts';
import { signIn } from './fixtures/owner.ts';
import { resetBookingLimits } from './fixtures/rate-limits.ts';
import { GROUP_SEATS, readSeed } from './fixtures/seed-owner.ts';

/**
 * Phase 12 M6: a group session on the E2E stack. Two invitees in separate browsers join the same
 * time, each sees the seats left go down, and one gives their seat back from the manage link.
 */

test.afterAll(resetBookingLimits);

/** A fresh browser for each invitee: no shared storage with the owner or each other. */
async function inviteePage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ timezoneId: 'America/New_York' });
  return context.newPage();
}

/** Books the event's first time; returns that time's label (e.g. "9:30 AM · 3 seats left"). */
async function joinFirstTime(page: Page, name: string, email: string): Promise<string> {
  const seed = readSeed();
  await page.goto(`/${seed.username}/${seed.groupEventSlug}`);
  await expect(page.getByText(`Group session · up to ${String(GROUP_SEATS)} people`)).toBeVisible();
  const label = await pickFirstTime(page);
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Book' }).click();
  await expect(page.getByRole('heading', { name: 'You are scheduled' })).toBeVisible();
  return label;
}

const seatsLeft = (left: number) => (left === 1 ? '1 seat left' : `${String(left)} seats left`);
const timeOf = (label: string) => label.split('·')[0]?.trim() ?? label;

test('two invitees join one group session; one gives the seat back', async ({
  page,
  browser,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'the group journey runs on desktop');
  const seed = readSeed();
  const run = randomUUID().slice(0, 8);
  const first = await inviteePage(browser);
  const second = await inviteePage(browser);
  const secondEmail = `gus-${run}@example.test`;

  // 1. The first invitee opens the session: every seat is still free.
  const firstLabel = await joinFirstTime(first, `Gia ${run}`, `gia-${run}@example.test`);
  expect(firstLabel).toContain(seatsLeft(GROUP_SEATS));

  // 2. The second invitee sees the same time with one seat fewer, and joins it.
  const secondLabel = await joinFirstTime(second, `Gus ${run}`, secondEmail);
  expect(timeOf(secondLabel)).toBe(timeOf(firstLabel));
  expect(secondLabel).toContain(seatsLeft(GROUP_SEATS - 1));

  // 3. The owner sees one session with two seats taken.
  await signIn(page, seed.email, seed.password);
  await page.goto('/app/bookings');
  const session = page.getByRole('button', { name: new RegExp(seed.groupEventTitle) });
  await expect(session).toHaveCount(1);
  await expect(session).toContainText(`2 of ${String(GROUP_SEATS)} seats taken`);

  // 4. The second invitee cancels from their own manage link; only their seat is freed.
  await second.goto(await manageLinkFor(secondEmail));
  await second.getByRole('button', { name: 'Cancel', exact: true }).click();
  await second.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(second.getByText('This booking is cancelled.')).toBeVisible();

  await page.reload();
  await expect(session).toContainText(`1 of ${String(GROUP_SEATS)} seats taken`);
  await session.click();
  await expect(page.getByText(`Gia ${run}`)).toBeVisible();

  // 5. The freed seat is offered again.
  const third = await inviteePage(browser);
  await third.goto(`/${seed.username}/${seed.groupEventSlug}`);
  const offered = await pickFirstTime(third);
  expect(timeOf(offered)).toBe(timeOf(firstLabel));
  expect(offered).toContain(seatsLeft(GROUP_SEATS - 1));
});
