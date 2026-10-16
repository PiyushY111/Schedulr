import { randomUUID } from 'node:crypto';

import { expect, test } from '@playwright/test';
import type { APIRequestContext, Browser, Page } from '@playwright/test';

import { WEB_URL } from './env.ts';
import { fillDetails, MAIL_TIMEOUT_MS, pickFirstTime } from './fixtures/booking-flow.ts';
import { messagesTo } from './fixtures/mailpit.ts';
import { ownerGet, ownerPost, signIn } from './fixtures/owner.ts';
import { readSeed } from './fixtures/seed-owner.ts';

/**
 * Phase 11 M7 journeys on the E2E stack: single-use links, one-off meetings, polls and
 * shared-availability snippets, from the owner's API call to the invitee's browser and inbox.
 * Owners create through the API (the builders have RTL coverage); invitees use the real pages.
 */
const ZONE = 'Asia/Kolkata';
const DAY_MS = 24 * 60 * 60_000;
const SEARCH_DAYS = 14;

const kolkataDate = (epochMs: number) =>
  new Date(epochMs + (5 * 60 + 30) * 60_000).toISOString().slice(0, 10);

/** A two-week range starting the day after tomorrow: past minimum notice, inside the window. */
const range = () => {
  const from = Date.now() + 2 * DAY_MS;
  return `from=${kolkataDate(from)}&to=${kolkataDate(from + SEARCH_DAYS * DAY_MS)}&tz=${ZONE}`;
};

interface Slots {
  days: { slots: { start: string }[] }[];
}
const startsOf = (slots: Slots) => slots.days.flatMap((day) => day.slots.map((s) => s.start));

async function seededEventId(request: APIRequestContext, slug: string): Promise<string> {
  const events = await ownerGet<{ id: string; slug: string }[]>(request, '/event-types');
  const event = events.find((item) => item.slug === slug);
  if (event === undefined) throw new Error(`seeded event ${slug} is missing`);
  return event.id;
}

async function ownerCreate<T>(request: APIRequestContext, path: string, body: object): Promise<T> {
  const res = await ownerPost(request, path, body);
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { data: T }).data;
}

/** Waits until `address` has a message whose subject contains `subject`. */
async function expectMail(address: string, subject: string) {
  await expect
    .poll(async () => (await messagesTo(address)).some((m) => m.Subject.includes(subject)), {
      timeout: MAIL_TIMEOUT_MS,
    })
    .toBe(true);
}

async function bookedHeading(page: Page) {
  await expect(page.getByRole('heading', { name: 'You are scheduled' })).toBeVisible();
}

/** A fresh browser for each invitee: no shared storage with the owner or each other. */
async function inviteePage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ timezoneId: 'America/New_York' });
  return context.newPage();
}

test.describe('Phase 11 special links', () => {
  test.beforeEach(async ({ page }) => {
    const seed = readSeed();
    await signIn(page, seed.email, seed.password);
  });

  test('single-use link: the invitee books once, then the link says it was used', async ({
    page,
    browser,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'the link journey runs on desktop');
    const seed = readSeed();
    const run = randomUUID().slice(0, 8);
    const link = await ownerCreate<{ url: string }>(page.request, '/links', {
      eventTypeId: await seededEventId(page.request, seed.eventSlug),
      label: `E2E ${run}`,
    });
    const invitee = await inviteePage(browser);

    await invitee.goto(link.url);
    await pickFirstTime(invitee);
    await fillDetails(invitee, `Lia ${run}`, `lia-${run}@example.test`);
    await bookedHeading(invitee);

    await invitee.goto(link.url);
    await expect(
      invitee.getByRole('heading', { name: 'This link has already been used.' }),
    ).toBeVisible();
  });

  test('one-off meeting: the custom title reaches the confirmation page and the email', async ({
    page,
    browser,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'the one-off journey runs on desktop');
    const run = randomUUID().slice(0, 8);
    const title = `Coffee ${run}`;
    const day = kolkataDate(Date.now() + 3 * DAY_MS);
    const created = await ownerCreate<{ url: string }>(page.request, '/one-off-meetings', {
      title,
      durationMin: 30,
      location: { kind: 'in_person', address: 'Blue Tokai, Indiranagar' },
      // 10:00–17:00 in Kolkata; the engine intersects it with the owner's real availability.
      windows: [{ startUtc: `${day}T04:30:00Z`, endUtc: `${day}T11:30:00Z` }],
    });
    const address = `omar-${run}@example.test`;
    const invitee = await inviteePage(browser);

    await invitee.goto(created.url);
    await pickFirstTime(invitee);
    await invitee.getByLabel('Name').fill(`Omar ${run}`);
    await invitee.getByLabel('Email').fill(address);
    await invitee.getByRole('button', { name: 'Book' }).click();

    await bookedHeading(invitee);
    await expect(invitee.getByText(title).first()).toBeVisible();
    await expectMail(address, `Confirmed: ${title}`);
  });

  test('poll: two voters (one edits), owner finalizes, everyone is emailed', async ({
    page,
    browser,
  }, info) => {
    test.skip(info.project.name !== 'desktop', 'the poll journey runs on desktop');
    const run = randomUUID().slice(0, 8);
    const title = `Planning ${run}`;
    const free = startsOf(
      await ownerGet<Slots>(page.request, `/polls/slots?${range()}&duration=60`),
    );
    // Three times on different hours, so the 60-minute options never overlap.
    const options = free.filter((_, index) => index % 4 === 0).slice(0, 3);
    expect(options).toHaveLength(3);
    const poll = await ownerCreate<{ id: string; url: string; options: { id: string }[] }>(
      page.request,
      '/polls',
      {
        title,
        durationMin: 60,
        location: null,
        timeZone: ZONE,
        deadline: new Date(Date.now() + DAY_MS).toISOString().replace(/\.\d{3}Z$/, 'Z'),
        holdSlots: true,
        options: options.map((startUtc) => ({ startUtc })),
      },
    );
    const voters = [
      { name: `Ann ${run}`, email: `ann-${run}@example.test`, first: 'Yes' },
      { name: `Ben ${run}`, email: `ben-${run}@example.test`, first: 'If needed' },
      { name: `Cat ${run}`, email: `cat-${run}@example.test`, first: 'No' },
    ];

    let annEditUrl = '';
    for (const voter of voters) {
      const voterPage = await inviteePage(browser);
      await voterPage.goto(poll.url);
      const groups = voterPage.locator('fieldset');
      await expect(groups).toHaveCount(3);
      await groups.nth(0).getByText(voter.first, { exact: true }).click();
      await groups.nth(1).getByText('No', { exact: true }).click();
      await groups.nth(2).getByText('No', { exact: true }).click();
      await voterPage.getByLabel('Name').fill(voter.name);
      await voterPage.getByLabel('Email').fill(voter.email);
      await voterPage.getByRole('button', { name: 'Send my answers' }).click();
      const thanks = voterPage.getByRole('status');
      await expect(thanks).toContainText('Your answers are saved');
      if (voter === voters[0]) annEditUrl = (await thanks.getByRole('link').textContent()) ?? '';
    }

    // Ann changes her answer for the second time through her edit link.
    const ann = await inviteePage(browser);
    await ann.goto(annEditUrl);
    await ann.locator('fieldset').nth(1).getByText('Yes', { exact: true }).click();
    await ann.getByRole('button', { name: 'Save my answers' }).click();
    await expect(ann.getByRole('status')).toContainText('Your answers are saved');

    const finalized = await ownerCreate<{ booking: { uid: string } }>(
      page.request,
      `/polls/${poll.id}/finalize`,
      { optionId: poll.options[0]?.id },
    );
    expect(finalized.booking.uid).toHaveLength(22);

    // Yes and If-needed voters are the attendees; the No voter hears which time was chosen.
    await expectMail(voters[0]?.email ?? '', 'Confirmed:');
    await expectMail(voters[1]?.email ?? '', 'Confirmed:');
    await expectMail(voters[2]?.email ?? '', `Time chosen: ${title}`);
  });

  test('quick-share snippet: one link books, the other falls back to alternatives', async ({
    page,
    browser,
  }) => {
    const seed = readSeed();
    const run = randomUUID().slice(0, 8);
    const eventTypeId = await seededEventId(page.request, seed.eventSlug);
    const free = startsOf(
      await ownerGet<Slots>(
        page.request,
        `/share-snippets/slots?${range()}&eventTypeId=${eventTypeId}`,
      ),
    );
    const snippet = await ownerCreate<{ links: { url: string }[]; html: string }>(
      page.request,
      '/share-snippets',
      {
        eventTypeId,
        slots: free.slice(0, 3).map((startUtc) => ({ startUtc, durationMin: 30 })),
        timeZone: ZONE,
        hold: true,
      },
    );
    expect(snippet.links).toHaveLength(3);
    expect(snippet.html).not.toContain('<script');
    const [first, second] = snippet.links.map((link) => link.url);
    const invitee = await inviteePage(browser);

    await invitee.goto(first ?? WEB_URL);
    await expect(invitee.getByRole('heading', { name: 'Confirm with your details' })).toBeVisible();
    await fillDetails(invitee, `Quinn ${run}`, `quinn-${run}@example.test`);
    await bookedHeading(invitee);

    await invitee.goto(second ?? WEB_URL);
    await expect(
      invitee.getByRole('heading', {
        name: 'A time from this email was already booked. Pick another time.',
      }),
    ).toBeVisible();
    await expect(invitee.getByRole('link', { name: 'See all times' })).toBeVisible();
  });
});

test.describe('Phase 11 public pages on a small phone', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('a snippet and a poll page fit 360 px without sideways scrolling', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'mobile', 'the narrow-viewport check runs on mobile');
    const seed = readSeed();
    await signIn(page, seed.email, seed.password);
    const eventTypeId = await seededEventId(page.request, seed.eventSlug);
    const free = startsOf(
      await ownerGet<Slots>(
        page.request,
        `/share-snippets/slots?${range()}&eventTypeId=${eventTypeId}`,
      ),
    );
    const snippet = await ownerCreate<{ links: { url: string }[] }>(
      page.request,
      '/share-snippets',
      {
        eventTypeId,
        slots: free.slice(-3).map((startUtc) => ({ startUtc, durationMin: 30 })),
        timeZone: ZONE,
        hold: false,
      },
    );
    const pollFree = startsOf(
      await ownerGet<Slots>(page.request, `/polls/slots?${range()}&duration=30`),
    );
    const poll = await ownerCreate<{ url: string }>(page.request, '/polls', {
      title: 'Narrow screen',
      durationMin: 30,
      location: null,
      timeZone: ZONE,
      deadline: new Date(Date.now() + DAY_MS).toISOString().replace(/\.\d{3}Z$/, 'Z'),
      options: pollFree.slice(-6, -3).map((startUtc) => ({ startUtc })),
    });

    for (const url of [snippet.links[0]?.url ?? WEB_URL, poll.url]) {
      await page.goto(url);
      await expect(page.getByRole('heading').first()).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, url).toBeLessThanOrEqual(0);
    }
  });
});
