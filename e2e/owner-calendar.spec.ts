import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

import { API_URL } from './env.ts';
import { readSeed } from './fixtures/seed-owner.ts';

/**
 * Phase 9 M9 on the E2E stack (fake Google, real API and worker): a busy event created in the
 * fake provider shows up in the owner's week view after a sync, and its time disappears from
 * the booking page. The owner is the seeded one (Asia/Kolkata, Mon–Fri 09:00–17:00).
 */
const ZONE_OFFSET_MS = (5 * 60 + 30) * 60_000;
const SYNC_TIMEOUT_MS = 30_000;
const DAY_MS = 24 * 60 * 60_000;

/** The next weekday at least two days ahead, as an Asia/Kolkata date (beyond minimum notice). */
function nextWeekday(): string {
  let day = Date.now() + 2 * DAY_MS;
  for (;;) {
    const local = new Date(day + ZONE_OFFSET_MS);
    const weekday = local.getUTCDay();
    if (weekday !== 0 && weekday !== 6) return local.toISOString().slice(0, 10);
    day += DAY_MS;
  }
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/auth/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app/);
}

/** An unsafe API call as the signed-in owner (session cookie plus a CSRF token). */
async function ownerPost(request: APIRequestContext, path: string, data: object) {
  const csrf = await request.get(`${API_URL}/api/v1/auth/csrf`);
  const token = ((await csrf.json()) as { data: { token: string } }).data.token;
  return request.post(`${API_URL}/api/v1${path}`, {
    data,
    headers: { 'X-CSRF-Token': token },
  });
}

test('a new Google event shows in the week view and hides the slot', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the week grid journey runs on desktop');
  const seed = readSeed();
  const date = nextWeekday();
  // 10:00–11:00 in Kolkata is 04:30–05:30 UTC.
  const start = `${date}T04:30:00Z`;
  const end = `${date}T05:30:00Z`;

  await signIn(page, seed.email, seed.password);

  // 1. Connect the fake Google account (imports its calendar).
  await page.goto('/app/integrations');
  const connect = page.getByRole('button', { name: 'Connect Google Calendar' });
  if (await connect.isVisible()) await connect.click();
  await expect(page.getByText('Connected').first()).toBeVisible({ timeout: SYNC_TIMEOUT_MS });

  // 2. Create the event in the fake provider, then ask for a sync (stands in for the webhook).
  const seeded = await ownerPost(page.request, '/dev/fake-calendar/events', {
    events: [{ id: `e2e-${date}`, start, end, summary: 'Dentist' }],
  });
  expect(seeded.status()).toBe(201);
  await ownerPost(page.request, '/integrations/refresh', {});

  // 3. The week view shows it, at 10:00 in the owner's zone, on the right day column.
  await expect
    .poll(
      async () => {
        await page.goto(`/app/calendar?view=week&date=${date}`);
        return page.getByRole('button', { name: /^Busy in .*, 10:00 to 11:00$/ }).count();
      },
      { timeout: SYNC_TIMEOUT_MS },
    )
    .toBeGreaterThan(0);
  const busy = page.getByRole('button', { name: /^Busy in .*, 10:00 to 11:00$/ }).first();
  // Rows are 15 minutes from local midnight: 10:00–11:00 is rows 40–44.
  await expect(busy).toHaveAttribute('data-rows', '40-44');

  // 4. The booking page no longer offers 10:00 or 10:30 that day.
  const slots = await page.request.get(
    `${API_URL}/api/v1/public/${seed.username}/${seed.eventSlug}/slots?from=${date}&to=${date}&tz=Asia/Kolkata`,
  );
  const body = (await slots.json()) as { data: { days: { slots: { start: string }[] }[] } };
  const starts = body.data.days.flatMap((day) => day.slots.map((slot) => slot.start));
  expect(starts).not.toContain(`${date}T04:30:00Z`);
  expect(starts).not.toContain(`${date}T05:00:00Z`);
});
