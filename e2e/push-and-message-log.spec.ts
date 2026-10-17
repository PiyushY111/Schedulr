import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:https';
import type { Server } from 'node:https';

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';

import { E2E, PUSH_SERVICE } from './env.ts';
import { fillDetails, pickFirstTime } from './fixtures/booking-flow.ts';
import { readSeed } from './fixtures/seed-owner.ts';

/**
 * Phase 10 exit journey (M4 + M6): a new booking reaches the owner's browser push within 5 s, and
 * the message log shows each email's delivery timeline.
 *
 * Browsers cannot subscribe without a real push service, so the owner's subscription is seeded
 * with real P-256 keys (the worker encrypts with them) and an endpoint on a local HTTPS server
 * standing in for the push service. The worker trusts its localhost test certificate through
 * NODE_EXTRA_CA_CERTS (playwright.config.ts).
 */
const PUSH_DEADLINE_MS = 5_000;

interface PushHit {
  path: string;
  at: number;
  encoding: string | undefined;
  authorization: string | undefined;
  ttl: string | undefined;
}

let pushService: Server;
const hits: PushHit[] = [];
let prisma: PrismaClient;

test.beforeAll(async () => {
  prisma = createPrismaClient({ url: E2E.databaseUrl });
  pushService = createServer(
    { cert: readFileSync(PUSH_SERVICE.certFile), key: readFileSync(PUSH_SERVICE.keyFile) },
    (req, res) => {
      hits.push({
        path: req.url ?? '',
        at: Date.now(),
        encoding: req.headers['content-encoding'],
        authorization: req.headers.authorization,
        ttl: req.headers.ttl as string | undefined,
      });
      req.resume();
      // A push service answers 201 Created for an accepted message (RFC 8030 §5).
      res.writeHead(201).end();
    },
  );
  await new Promise<void>((resolve) => {
    pushService.listen(PUSH_SERVICE.port, '127.0.0.1', resolve);
  });
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => {
    pushService.close(() => {
      resolve();
    });
  });
  await prisma.$disconnect();
});

/** A browser-like subscription: real keys so RFC 8291 encryption works, our endpoint. */
async function seedSubscription(ownerEmail: string, path: string) {
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: ownerEmail } });
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  await prisma.pushSubscription.create({
    data: {
      userId: owner.id,
      endpoint: `https://localhost:${String(PUSH_SERVICE.port)}${path}`,
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
      userAgent: 'Playwright (mock push service)',
    },
  });
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/auth/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app/);
}

test('a new booking → browser push within 5 s → the message log shows each email’s timeline', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'the push journey runs on desktop');
  const seed = readSeed();
  const run = randomUUID().slice(0, 8);
  const invitee = `push-${run}@example.test`;
  const path = `/push/${run}`;
  await seedSubscription(seed.email, path);

  // Book as an invitee.
  await page.goto(`/${seed.username}`);
  await page.getByRole('link', { name: new RegExp(seed.eventTitle) }).click();
  await pickFirstTime(page);
  await fillDetails(page, `Push ${run}`, invitee);
  await expect(page.getByRole('heading', { name: 'You are scheduled' })).toBeVisible();
  const bookedAt = Date.now();

  // The push service gets an encrypted, VAPID-signed message for the owner's device in < 5 s.
  await expect
    .poll(() => hits.some((hit) => hit.path === path), { timeout: PUSH_DEADLINE_MS })
    .toBe(true);
  const hit = hits.find((candidate) => candidate.path === path);
  expect(hit).toMatchObject({ encoding: 'aes128gcm' });
  expect(hit?.authorization).toMatch(/^vapid t=.+, k=.+/);
  expect((hit?.at ?? Number.POSITIVE_INFINITY) - bookedAt).toBeLessThan(PUSH_DEADLINE_MS);

  // The owner's message log: the invitee's confirmation, with its delivery timeline.
  await signIn(page, seed.email, seed.password);
  await page.goto('/app/email/messages');
  await page.getByLabel('Search').fill(invitee);
  const link = page.getByRole('link', { name: /Confirmed/ }).first();
  await expect(link).toBeVisible({ timeout: 30_000 });
  await link.click();
  const timeline = page.getByRole('list', { name: 'Delivery timeline' });
  await expect(timeline.getByRole('heading', { name: 'Queued' })).toBeVisible();
  // Relay mode hands mail to Mailpit: the mailer records the SMTP acceptance as Sent.
  await expect(timeline.getByRole('heading', { name: 'Sent' })).toBeVisible({ timeout: 30_000 });
});
