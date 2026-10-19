import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';

import { pickFirstTime } from './fixtures/booking-flow.ts';
import { withDb } from './fixtures/db.ts';
import { ownerGet, ownerPost, signIn } from './fixtures/owner.ts';
import { resetBookingLimits } from './fixtures/rate-limits.ts';
import { readSeed } from './fixtures/seed-owner.ts';

/**
 * Phase 13 M7: a routing form sends a "Sales" answer to the intro event with the invitee's name
 * and email filled in; the booking made from it is linked to the submission (stats count it).
 */
test.afterAll(resetBookingLimits);

const FIELDS = [
  { id: 'name', label: 'Your name', type: 'SHORT_TEXT', required: true },
  { id: 'email', label: 'Work email', type: 'EMAIL', required: true },
  {
    id: 'topic',
    label: 'What do you need?',
    type: 'SINGLE_SELECT',
    required: true,
    options: ['Sales', 'Support'],
  },
];

async function created<T>(request: APIRequestContext, path: string, body: object): Promise<T> {
  const res = await ownerPost(request, path, body);
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { data: T }).data;
}

test('a routed answer opens the event prefilled, and its booking links to the submission', async ({
  page,
  browser,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'the routing journey runs on desktop');
  const seed = readSeed();
  const run = randomUUID().slice(0, 8);

  // 1. The owner builds "Sales vs Support" (the builders have RTL coverage; this uses the API).
  await signIn(page, seed.email, seed.password);
  const events = await ownerGet<{ id: string; slug: string }[]>(page.request, '/event-types');
  const intro = events.find((event) => event.slug === seed.eventSlug);
  if (intro === undefined) throw new Error('the seeded intro event is missing');
  const form = await created<{ id: string }>(page.request, '/routing-forms', {
    slug: `contact-${run}`,
    title: 'Sales vs Support',
    fields: FIELDS,
    fallback: { type: 'message', text: 'Thanks! We will write back.' },
  });
  await created(page.request, `/routing-forms/${form.id}/rules`, {
    match: 'all',
    conditions: [{ fieldId: 'topic', operator: 'equals', value: 'Sales' }],
    target: {
      type: 'event_type',
      eventTypeId: intro.id,
      prefill: { name: 'name', email: 'email' },
    },
  });

  // 2. An invitee answers it and lands on the intro event.
  const invitee = await (await browser.newContext({ timezoneId: 'America/New_York' })).newPage();
  const email = `routed-${run}@example.test`;
  await invitee.goto(`/${seed.username}/r/contact-${run}`);
  await invitee.getByLabel(/Your name/).fill(`Rio ${run}`);
  await invitee.getByLabel(/Work email/).fill(email);
  await invitee.getByRole('radio', { name: 'Sales' }).check();
  await invitee.getByRole('button', { name: /Continue/ }).click();
  await expect(invitee).toHaveURL(new RegExp(`/${seed.username}/${seed.eventSlug}\\?`));

  // 3. Name and email are filled in on the details step; the booking goes through.
  await pickFirstTime(invitee);
  await expect(invitee.getByLabel('Name')).toHaveValue(`Rio ${run}`);
  await expect(invitee.getByLabel('Email')).toHaveValue(email);
  await invitee.getByLabel('Company').fill('Acme');
  await invitee.getByRole('button', { name: 'Book' }).click();
  await expect(invitee.getByRole('heading', { name: 'You are scheduled' })).toBeVisible();

  // 4. The submission records the booking; the form's stats count it.
  const linked = await withDb((prisma) =>
    prisma.routingSubmission.count({ where: { formId: form.id, bookingId: { not: null } } }),
  );
  expect(linked).toBe(1);
  const stats = await ownerGet<{ total: number; booked: number }>(
    page.request,
    `/routing-forms/${form.id}/stats`,
  );
  expect(stats).toMatchObject({ total: 1, booked: 1 });
});
