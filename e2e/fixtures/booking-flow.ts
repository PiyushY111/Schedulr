import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

import { WEB_URL } from '../env.ts';

import { findMessage } from './mailpit.ts';

export const MAIL_TIMEOUT_MS = 30_000;

/** Open the first day with times using the keyboard only, then pick its first time. */
export async function pickFirstTime(page: Page): Promise<string> {
  const grid = page.getByRole('grid');
  // Wait for the month's times: until then no day is marked available.
  const available = grid.getByRole('button', { name: /, \d+ times? available$/ });
  const jump = page.getByRole('button', { name: 'Jump to the next available date' });
  await expect(available.first().or(jump)).toBeVisible();
  if (await jump.isVisible()) {
    await jump.click();
    await expect(available.first()).toBeVisible();
  }

  // The grid's single tab stop is the first day with times.
  await grid.locator('button[tabindex="0"]').focus();
  await page.keyboard.press('Enter');
  const times = page.getByRole('list', { name: /^Times on / });
  const first = times.getByRole('button').first();
  const label = (await first.textContent()) ?? '';
  await first.click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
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
