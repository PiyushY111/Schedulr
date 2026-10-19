import { expect } from '@playwright/test';
import type { FrameLocator, Page } from '@playwright/test';

import { WEB_URL } from '../env.ts';

import { findMessage } from './mailpit.ts';

export const MAIL_TIMEOUT_MS = 30_000;

const DAY_MS = 86_400_000;

/**
 * The first `weekday` (0 = Sunday) at least `minDays` after today in `timeZone`, as YYYY-MM-DD.
 * Phase 13 specs book their own far-off day, so the earliest times other specs take never clash.
 */
export function dateAhead(minDays: number, weekday: number, timeZone: string): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());
  let day = Date.parse(`${today}T12:00:00Z`) + minDays * DAY_MS;
  while (new Date(day).getUTCDay() !== weekday) day += DAY_MS;
  return new Date(day).toISOString().slice(0, 10);
}

/** On a booking page opened with `?date=`: pick that day's first time and go to the form. */
export async function pickFirstTimeOn(page: Page): Promise<string> {
  const first = page
    .getByRole('list', { name: /^Times on / })
    .getByRole('button')
    .first();
  const label = (await first.textContent()) ?? '';
  await first.click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  return label;
}

/**
 * Open the first day with times using the keyboard only, then pick its first time. `scope` is the
 * booking page's frame when it is embedded (Phase 12); keys still go through `page`.
 */
export async function pickFirstTime(
  page: Page,
  scope: Page | FrameLocator = page,
): Promise<string> {
  const grid = scope.getByRole('grid');
  // Wait for the month's times: until then no day is marked available.
  const available = grid.getByRole('button', { name: /, \d+ times? available$/ });
  const jump = scope.getByRole('button', { name: 'Jump to the next available date' });
  await expect(available.first().or(jump)).toBeVisible();
  if (await jump.isVisible()) {
    await jump.click();
    await expect(available.first()).toBeVisible();
  }

  // The grid's single tab stop is the first day with times.
  await grid.locator('button[tabindex="0"]').focus();
  await page.keyboard.press('Enter');
  const times = scope.getByRole('list', { name: /^Times on / });
  const first = times.getByRole('button').first();
  const label = (await first.textContent()) ?? '';
  await first.click();
  await scope.getByRole('button', { name: 'Next', exact: true }).click();
  return label;
}

export async function fillDetails(page: Page, name: string, email: string) {
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Company').fill('Acme');
  await page.getByRole('button', { name: 'Book' }).click();
}

/** The manage link from the newest email to `address` that has one. */
export async function manageLinkFor(address: string): Promise<string> {
  let link = '';
  await expect
    .poll(
      async () => {
        const text = (await findMessage(address, '/manage/')) ?? '';
        link = /\/manage\/[A-Za-z0-9_-]+/.exec(text)?.[0] ?? '';
        return link;
      },
      { timeout: MAIL_TIMEOUT_MS },
    )
    .not.toBe('');
  return `${WEB_URL}${link}`;
}
