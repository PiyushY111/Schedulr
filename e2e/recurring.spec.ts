import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import { dateAhead, manageLinkFor, pickFirstTimeOn } from './fixtures/booking-flow.ts';
import { withDb } from './fixtures/db.ts';
import { resetBookingLimits } from './fixtures/rate-limits.ts';
import { readSeed } from './fixtures/seed-owner.ts';

/**
 * Phase 13 M7: a 6-week series booked from the booking form (every date previewed, all booked at
 * once); then one date is cancelled from the manage page and only that one goes.
 */
const WEEKS = 6;
const ZONE = 'America/New_York';
/** A Thursday four weeks out: the six weeks after it stay clear of the other specs. */
const FIRST_DAY = dateAhead(28, 4, ZONE);

test.afterAll(resetBookingLimits);

test('a six-week series books all dates, and one date can be cancelled alone', async ({
  browser,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'the series journey runs on desktop');
  const seed = readSeed();
  const run = randomUUID().slice(0, 8);
  const email = `series-${run}@example.test`;
  const page = await (await browser.newContext({ timezoneId: ZONE })).newPage();

  // 1. Pick a time, ask for it weekly six times; the preview lists every date as free.
  await page.goto(`/${seed.username}/${seed.recurringEventSlug}?date=${FIRST_DAY}`);
  await pickFirstTimeOn(page);
  await page.getByLabel('Name').fill(`Sid ${run}`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('How often').selectOption('WEEKLY');
  await page.getByLabel('Number of meetings').selectOption(String(WEEKS));
  const preview = page.getByRole('list', { name: 'Dates in this series' });
  await expect(preview.getByRole('listitem')).toHaveCount(WEEKS);
  await expect(page.getByText(/Some dates are not free/)).toHaveCount(0);

  // 2. One click books all six; the confirmation lists them.
  await page.getByRole('button', { name: `Book ${String(WEEKS)} meetings` }).click();
  await expect(page.getByRole('heading', { name: 'You are scheduled' })).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'Every date of this series' }).getByRole('listitem'),
  ).toHaveCount(WEEKS);

  // 3. The manage link (from the one confirmation email) shows the series; cancel week 2 only.
  await page.goto(await manageLinkFor(email));
  const series = page.getByRole('region', { name: `Weekly, ${String(WEEKS)} meetings` });
  await expect(series.getByRole('listitem')).toHaveCount(WEEKS);
  await series
    .getByRole('button', { name: /^Cancel / })
    .first()
    .click();
  await page.getByRole('button', { name: 'Cancel meeting' }).click();
  await expect(series.getByText('Cancelled')).toHaveCount(1);

  const statuses = await withDb(async (prisma) =>
    (
      await prisma.booking.findMany({
        where: { seriesId: { not: null }, attendees: { some: { email } } },
        orderBy: { occurrenceIndex: 'asc' },
        select: { status: true },
      })
    ).map((row) => row.status),
  );
  expect(statuses).toEqual([
    'CONFIRMED',
    'CANCELLED',
    'CONFIRMED',
    'CONFIRMED',
    'CONFIRMED',
    'CONFIRMED',
  ]);
});
