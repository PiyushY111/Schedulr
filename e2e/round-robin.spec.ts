import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';

import { dateAhead, pickFirstTimeOn } from './fixtures/booking-flow.ts';
import { withDb } from './fixtures/db.ts';
import { resetBookingLimits } from './fixtures/rate-limits.ts';
import { readSeed } from './fixtures/seed-owner.ts';

/**
 * Phase 13 M7: a round-robin event of the owner and their co-host (equal weights) booked six
 * times from two browsers: the bookings alternate between the two hosts, three each.
 */
const BOOKINGS = 6;
const ZONE = 'America/New_York';
/** A Tuesday three weeks out: no other spec books the hosts then. */
const DAY = dateAhead(21, 2, ZONE);

test.beforeAll(resetBookingLimits);
test.afterAll(resetBookingLimits);

async function inviteePage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ timezoneId: ZONE });
  return context.newPage();
}

test('six round-robin bookings alternate between two equally weighted hosts', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'the round-robin journey runs on desktop');
  const seed = readSeed();
  const run = randomUUID().slice(0, 8);
  const contexts = [await inviteePage(browser), await inviteePage(browser)];

  for (let n = 0; n < BOOKINGS; n += 1) {
    const page = contexts[n % 2];
    if (page === undefined) throw new Error('no browser');
    await page.goto(`/${seed.username}/${seed.poolEventSlug}?date=${DAY}`);
    await pickFirstTimeOn(page);
    await page.getByLabel('Name').fill(`Robin ${run} ${String(n)}`);
    await page.getByLabel('Email').fill(`robin-${run}-${String(n)}@example.test`);
    await page.getByRole('button', { name: 'Book' }).click();
    await expect(page.getByRole('heading', { name: 'You are scheduled' })).toBeVisible();
  }

  const hosts = await withDb(async (prisma) =>
    (
      await prisma.booking.findMany({
        where: {
          eventType: { slug: seed.poolEventSlug },
          attendees: { some: { email: { contains: run } } },
        },
        orderBy: { createdAt: 'asc' },
        select: { hostId: true },
      })
    ).map((row) => row.hostId),
  );
  expect(hosts).toHaveLength(BOOKINGS);
  // Equal weights, picked by deficit then recency: never the same host twice in a row.
  for (let n = 1; n < hosts.length; n += 1) expect(hosts[n]).not.toBe(hosts[n - 1]);
  expect(new Set(hosts).size).toBe(2);
});
