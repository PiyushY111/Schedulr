import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';

import {
  fillDetails,
  MAIL_TIMEOUT_MS,
  manageLinkFor,
  pickFirstTime,
} from './fixtures/booking-flow.ts';
import { invitesTo } from './fixtures/mailpit.ts';
import type { Invite } from './fixtures/mailpit.ts';
import { readSeed } from './fixtures/seed-owner.ts';

/**
 * Phase 7 M9 regression (relay mode → Mailpit): the invitee's emails carry one calendar event
 * through its life: REQUEST, REQUEST with a higher SEQUENCE on reschedule, CANCEL on cancel.
 */
async function waitForInvite(address: string, match: (invite: Invite) => boolean): Promise<Invite> {
  let found: Invite | undefined;
  await expect
    .poll(
      async () => {
        found = (await invitesTo(address)).find(match);
        return found !== undefined;
      },
      { timeout: MAIL_TIMEOUT_MS },
    )
    .toBe(true);
  if (found === undefined) throw new Error('unreachable: poll passed without an invite');
  return found;
}

test('booking emails: confirm, reschedule (SEQUENCE bumped), cancel (METHOD:CANCEL)', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'the email journey runs on desktop');
  const seed = readSeed();
  const run = randomUUID().slice(0, 8);
  const invitee = `bea-${run}@example.test`;

  await page.goto(`/${seed.username}`);
  await page.getByRole('link', { name: new RegExp(seed.eventTitle) }).click();
  await pickFirstTime(page);
  await fillDetails(page, `Bea ${run}`, invitee);
  await expect(page.getByRole('heading', { name: 'You are scheduled' })).toBeVisible();

  // Confirmation: a manage link and a REQUEST invite.
  const manage = await manageLinkFor(invitee);
  const confirmed = await waitForInvite(invitee, (invite) => invite.method === 'REQUEST');

  // Reschedule from the email link: the same event, a higher SEQUENCE.
  await page.goto(manage);
  await page.getByRole('button', { name: 'Reschedule' }).click();
  await pickFirstTime(page);
  await expect(page.getByRole('heading', { name: 'Your booking was rescheduled' })).toBeVisible();
  const rescheduled = await waitForInvite(
    invitee,
    (invite) => invite.method === 'REQUEST' && invite.messageId !== confirmed.messageId,
  );
  expect(rescheduled.uid).toBe(confirmed.uid);
  expect(rescheduled.sequence).toBeGreaterThan(confirmed.sequence);

  // Cancel: METHOD:CANCEL for that same event removes it from the invitee's calendar.
  await page.getByRole('link', { name: 'Reschedule or cancel' }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByLabel(/Reason/).fill('Testing cancellation email');
  await page.getByRole('button', { name: 'Cancel booking' }).click();
  await expect(page.getByText('This booking is cancelled.')).toBeVisible();
  const cancelled = await waitForInvite(invitee, (invite) => invite.method === 'CANCEL');
  expect(cancelled.uid).toBe(confirmed.uid);
  expect(cancelled.sequence).toBeGreaterThanOrEqual(rescheduled.sequence);
});
