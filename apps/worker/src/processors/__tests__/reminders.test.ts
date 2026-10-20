import type { Job, Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { PrismaClient } from '@scheduler/db';
import {
  createEmailQueue,
  createReminderQueue,
  createReminderScheduler,
  createSendEmail,
  createTemplateCustomizer,
  templateRenderer,
} from '@scheduler/email-engine';
import type { SendEmail } from '@scheduler/email-engine';
import { createPrismaReminderStore } from '@scheduler/email-engine/reminder-store';
import { createPrismaEmailStore } from '@scheduler/email-engine/store';
import { verifyUnsubscribeToken } from '@scheduler/email-engine/unsubscribe';
import type { EmailQueueLike, RemindersQueueLike } from '@scheduler/jobs';
import {
  createAttendee,
  createBooking,
  createCoHost,
  createEventType,
  createOwner,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import {
  createTestQueue,
  createTestRedis,
  getTestPrisma,
  getTestRedis,
  silentLogger,
} from '../../__tests__/helpers';
import { createNotificationTemplateRepository } from '../../mail/notification-template.repository';
import { createWorker } from '../../worker-factory';
import { createBookingEffectsRepository } from '../booking-effects/repository';
import { createRemindersProcessor } from '../reminders';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SECRET = 'u'.repeat(32);
const SETTINGS = { webUrl: 'https://app.test', senderName: 'Schedulr', unsubscribeSecret: SECRET };

let prisma: PrismaClient;
let redis: Redis;
let now: number;
let ownerEmail: string;
let ownerId: string;
let eventTypeId: string;

beforeAll(() => {
  prisma = getTestPrisma();
  redis = getTestRedis();
});

afterAll(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  now = Date.now();
  const { user } = await createOwner(prisma);
  ({ id: ownerId, email: ownerEmail } = user);
  ({ id: eventTypeId } = await createEventType(prisma, ownerId));
});

function engine(deliveryQueue?: EmailQueueLike): SendEmail {
  return createSendEmail({
    customizer: createTemplateCustomizer({ lookup: createNotificationTemplateRepository(prisma) }),
    store: createPrismaEmailStore(prisma),
    queue: createEmailQueue(
      deliveryQueue ?? {
        name: 'email-delivery',
        add: () => Promise.resolve(),
        getJob: () => Promise.resolve(undefined),
      },
    ),
    renderer: templateRenderer,
    clock: { now: () => now },
    logger: silentLogger,
    sender: {
      fromEmail: 'notifications@scheduler.test',
      fromName: 'Schedulr',
      domain: 'scheduler.test',
    },
  });
}

const processor = (sendEmail: SendEmail = engine()) =>
  createRemindersProcessor({
    repository: createBookingEffectsRepository(prisma),
    sendEmail,
    store: createPrismaReminderStore(prisma),
    scheduler: { recover: () => Promise.resolve({ restored: 0, missed: 0, created: 0 }) },
    clock: { now: () => now },
    settings: SETTINGS,
  });

async function booking(startUtc = now + 3 * HOUR) {
  const row = await createBooking(
    prisma,
    { hostId: ownerId, eventTypeId },
    { startUtc: new Date(startUtc), title: 'Intro' },
  );
  await createAttendee(prisma, row.id, { name: 'Alice', email: 'alice@example.com' });
  return row;
}

async function reminderJob(
  row: { id: string; startUtc: Date },
  audience: 'invitee' | 'owner' = 'invitee',
  offsetMin = 60,
) {
  const jobId = `rem_${row.id}_${audience}_${String(offsetMin)}_${String(row.startUtc.getTime())}`;
  await prisma.scheduledJob.create({
    data: {
      bookingId: row.id,
      jobId,
      type: audience === 'owner' ? 'REMINDER_OWNER' : 'REMINDER_INVITEE',
      offsetMinutes: offsetMin,
      runAt: new Date(row.startUtc.getTime() - offsetMin * MINUTE),
    },
  });
  return {
    id: jobId,
    name: 'send-reminder',
    data: { bookingId: row.id, audience, offsetMin, startUtcMs: row.startUtc.getTime() },
  } as unknown as Job;
}
const context = () => ({ prisma, logger: silentLogger });
const rowStatus = async (jobId: string | undefined) =>
  (await prisma.scheduledJob.findUniqueOrThrow({ where: { jobId: jobId ?? '' } })).status;

describe('send-reminder', () => {
  it('stores one REMINDER email with List-Unsubscribe, deduped by the job id; the row is DONE', async () => {
    const row = await booking();
    const job = await reminderJob(row);

    await processor()(job, context());
    await processor()(job, context());

    const messages = await prisma.emailMessage.findMany();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      category: 'REMINDER',
      templateKey: 'booking.reminder',
      toEmail: 'alice@example.com',
      dedupeKey: job.id,
      subject: 'Reminder: Intro in 1 hour',
      replyTo: ownerEmail,
    });
    expect(verifyUnsubscribeToken(messages[0]?.unsubscribeToken ?? '', SECRET)).toEqual({
      email: 'alice@example.com',
      scope: 'REMINDER',
      ownerId,
    });
    expect(messages[0]?.textBody).toContain('https://app.test/unsubscribe/');
    expect(await rowStatus(job.id)).toBe('DONE');
  });

  it("reminds the owner on the owner's side", async () => {
    const row = await booking();
    const job = await reminderJob(row, 'owner', 1440);

    await processor()(job, context());

    expect(await prisma.emailMessage.findFirstOrThrow()).toMatchObject({
      toEmail: ownerEmail,
      replyTo: 'alice@example.com',
      subject: 'Reminder: Intro in 24 hours',
    });
  });

  it('reminds every host of a collective booking, each as their own email (Phase 13)', async () => {
    const row = await booking();
    const { user: coHost } = await createCoHost(prisma, ownerId, { email: 'kim@example.com' });
    await prisma.bookingHost.create({
      data: {
        bookingId: row.id,
        userId: coHost.id,
        role: 'HOST',
        startUtc: row.startUtc,
        endUtc: row.endUtc,
        active: true,
      },
    });
    const job = await reminderJob(row, 'owner', 1440);

    await processor()(job, context());

    const messages = await prisma.emailMessage.findMany({ orderBy: { toEmail: 'asc' } });
    expect(messages.map((message) => message.toEmail).sort()).toEqual(
      [ownerEmail, 'kim@example.com'].sort(),
    );
    expect(new Set(messages.map((message) => message.dedupeKey)).size).toBe(2);
  });

  it('a stale job (the booking moved) sends nothing and its row is CANCELLED', async () => {
    const row = await booking();
    const job = await reminderJob(row);
    await prisma.booking.update({
      where: { id: row.id },
      data: {
        startUtc: new Date(row.startUtc.getTime() + HOUR),
        endUtc: new Date(row.endUtc.getTime() + HOUR),
      },
    });

    expect(await processor()(job, context())).toEqual({ status: 'stale' });
    expect(await prisma.emailMessage.count()).toBe(0);
    expect(await rowStatus(job.id)).toBe('CANCELLED');
  });

  it('a cancelled booking is stale too', async () => {
    const row = await booking();
    const job = await reminderJob(row);
    await prisma.booking.update({
      where: { id: row.id },
      data: { status: 'CANCELLED', cancelledAt: new Date(now), cancelledBy: 'owner' },
    });

    expect(await processor()(job, context())).toEqual({ status: 'stale' });
  });

  it('after the start → MISSED, never a late reminder', async () => {
    const row = await booking();
    const job = await reminderJob(row);
    now = row.startUtc.getTime() + MINUTE;

    expect(await processor()(job, context())).toEqual({ status: 'missed' });
    expect(await prisma.emailMessage.count()).toBe(0);
    expect(await rowStatus(job.id)).toBe('MISSED');
  });

  it('recover jobs run the scheduler recovery; unknown jobs are ignored', async () => {
    const recover = processor();

    expect(await recover({ name: 'recover', data: {} } as Job, context())).toEqual({
      restored: 0,
      missed: 0,
      created: 0,
    });
    expect(await recover({ name: 'mystery', data: {} } as Job, context())).toEqual({
      status: 'unknown_job',
    });
  });
});

describe('scheduled → due → delivered', () => {
  let remindersRedis: Redis;
  let deliveryRedis: Redis;
  let workerRedis: Redis;
  let reminders: Queue;
  let delivery: Queue;
  let worker: Worker | undefined;

  beforeEach(() => {
    remindersRedis = createTestRedis();
    deliveryRedis = createTestRedis();
    workerRedis = createTestRedis();
    reminders = createTestQueue('reminders', remindersRedis);
    delivery = createTestQueue('email-delivery', deliveryRedis);
  });

  afterEach(async () => {
    await worker?.close();
    worker = undefined;
    await reminders.close();
    await delivery.close();
    for (const connection of [remindersRedis, deliveryRedis, workerRedis]) connection.disconnect();
  });

  it('a booking scheduled by the effects handler gets its reminder into the email-delivery queue at runAt', async () => {
    const row = await booking(now + 2 * HOUR);
    const scheduler = createReminderScheduler({
      store: createPrismaReminderStore(prisma),
      queue: createReminderQueue(reminders as unknown as RemindersQueueLike),
      clock: { now: () => now },
      logger: silentLogger,
    });
    await scheduler.schedule(row.id);
    const [inviteeJob] = (await reminders.getDelayed()).filter((job) =>
      job.id?.includes('_invitee_60_'),
    );
    expect(inviteeJob?.opts.delay).toBe(HOUR);

    worker = createWorker('reminders', processor(engine(delivery as unknown as EmailQueueLike)), {
      connection: workerRedis,
      logger: silentLogger,
      prisma,
      concurrency: 1,
    });
    // "runAt arrives": promote the delayed job instead of waiting an hour.
    await inviteeJob?.promote();

    await expect
      .poll(async () => (await delivery.getJobs(['prioritized', 'waiting'])).length, {
        timeout: 5000,
      })
      .toBe(1);
    // The row is marked DONE just after the email is queued: wait for it too.
    await expect.poll(() => rowStatus(inviteeJob?.id), { timeout: 5000 }).toBe('DONE');
  });
});

describe('custom wording (Phase 10 M2)', () => {
  it('uses a template saved after the reminder was queued: resolution happens when it runs', async () => {
    const row = await booking();
    const job = await reminderJob(row);
    // The owner edits the reminder wording after the job was scheduled.
    await prisma.notificationTemplate.create({
      data: {
        ownerId,
        trigger: 'REMINDER',
        audience: 'INVITEE',
        subject: 'Heads up, {{ invitee.first_name }}: {{ event.title }} {{ booking.starts_in }}',
        body: 'See you soon.',
      },
    });

    await processor()(job, context());

    const message = await prisma.emailMessage.findFirstOrThrow({ include: { events: true } });
    expect(message.subject).toBe('Heads up, Alice: Intro in 1 hour');
    expect(message.textBody).toContain('https://app.test/unsubscribe/');
    expect(message.events[0]?.detail).toMatchObject({
      template: expect.stringMatching(/^custom:/),
    });
  });
});

describe('group sessions (Phase 12)', () => {
  async function session(startUtc = now + 3 * HOUR) {
    const row = await createBooking(
      prisma,
      { hostId: ownerId, eventTypeId },
      { startUtc: new Date(startUtc), title: 'Workshop', seatLimit: 10, seatsTaken: 2 },
    );
    await createAttendee(prisma, row.id, { name: 'Ann', email: 'ann@example.com' });
    await createAttendee(prisma, row.id, { name: 'Bob', email: 'bob@example.com' });
    await createAttendee(prisma, row.id, {
      name: 'Cat',
      email: 'cat@example.com',
      status: 'CANCELLED',
      cancelledAt: new Date(now),
    });
    return row;
  }

  it('reminds every attendee who kept a seat, each with their own email', async () => {
    const row = await session();
    const job = await reminderJob(row);

    await processor()(job, context());
    await processor()(job, context());

    const messages = await prisma.emailMessage.findMany({ orderBy: { toEmail: 'asc' } });
    expect(messages.map((m) => m.toEmail)).toEqual(['ann@example.com', 'bob@example.com']);
    expect(new Set(messages.map((m) => m.dedupeKey)).size).toBe(2);
    expect(await rowStatus(job.id)).toBe('DONE');
  });

  it('reminds the owner once', async () => {
    const row = await session();

    await processor()(await reminderJob(row, 'owner'), context());

    expect(await prisma.emailMessage.count()).toBe(1);
  });
});
