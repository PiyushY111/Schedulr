import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { EMBED_HOST_URL } from './env.ts';
import { pickFirstTime } from './fixtures/booking-flow.ts';
import { startEmbedHost, stopEmbedHost } from './fixtures/embed-host.ts';
import { resetBookingLimits } from './fixtures/rate-limits.ts';
import { readSeed } from './fixtures/seed-owner.ts';

/**
 * Phase 12 M6: the embed script on a plain HTML page served from another site than the app
 * (`127.0.0.1` vs `localhost`), as a stranger's website would load it. The framing headers
 * (`/embed/*` framable, everything else not) are set by the host in front of the built site, not
 * by the dev server; they are checked by `render-yaml.test.ts`, the edge middleware tests, and
 * the post-deploy `curl -I` step in docs/runbooks/v2-release.md.
 */
let host: Server;

test.beforeAll(async () => {
  const seed = readSeed();
  host = await startEmbedHost(`${seed.username}/${seed.eventSlug}`);
});

test.afterAll(async () => {
  await stopEmbedHost(host);
  await resetBookingLimits();
});

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Book a time' });

test('an inline embed books on the host page and tells it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'the inline journey runs on desktop');
  const seed = readSeed();
  const run = randomUUID().slice(0, 8);
  await page.goto(EMBED_HOST_URL);
  const frame = page.frameLocator('#inline iframe');

  // The booking page without the app around it, with the name already filled in.
  await expect(frame.getByRole('heading', { level: 1, name: seed.eventTitle })).toBeVisible();
  await pickFirstTime(page, frame);
  await expect(frame.getByLabel('Name')).toHaveValue('Embed Tester');
  await frame.getByLabel('Email').fill(`emb-${run}@example.test`);
  await frame.getByLabel('Company').fill('Acme');
  await frame.getByRole('button', { name: 'Book' }).click();

  await expect(frame.getByRole('heading', { name: 'You are scheduled' })).toBeVisible();
  // The host page heard about it (no PII in the message: D6).
  await expect(page.getByRole('status')).toHaveText(/^booking\.completed CONFIRMED \d{4}-/);
  // The page's resize messages size the frame (so it never scrolls inside).
  await expect(page.locator('#inline iframe')).toHaveAttribute('style', /height: \d+px/);
});

test('the popup opens and closes with the keyboard and keeps focus inside', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'the keyboard journey runs on desktop');
  await page.goto(EMBED_HOST_URL);
  const trigger = page.getByRole('button', { name: 'Book (popup)' });

  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(dialog(page)).toBeVisible();
  const close = dialog(page).getByRole('button', { name: 'Close' });
  await expect(close).toBeFocused();
  await expect(dialog(page).frameLocator('iframe').getByRole('grid')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(trigger).toBeFocused();

  // Shift+Tab from the first control wraps inside the dialog instead of reaching the page.
  await page.keyboard.press('Enter');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  const inside = await page.evaluate(() =>
    Boolean(document.activeElement?.shadowRoot?.querySelector('[role="dialog"]')),
  );
  expect(inside).toBe(true);
  await close.click();
  await expect(dialog(page)).toBeHidden();

  // The floating badge opens the same kind of dialog.
  await page.getByRole('button', { name: 'Book a call' }).click();
  await expect(dialog(page)).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Close' }).click();
  await expect(dialog(page)).toBeHidden();
});

test('the popup fits a 360 px phone screen', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'the phone check runs on the mobile project');
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(EMBED_HOST_URL);

  await page.getByRole('button', { name: 'Book (popup)' }).tap();
  await expect(dialog(page)).toBeVisible();
  const box = await dialog(page).boundingBox();
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((box?.x ?? 0) + (box?.width ?? Infinity)).toBeLessThanOrEqual(360);

  const booking = dialog(page).frameLocator('iframe');
  await expect(booking.getByRole('grid')).toBeVisible();
  const frame = await (await dialog(page).locator('iframe').elementHandle()).contentFrame();
  const overflow = await frame?.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
