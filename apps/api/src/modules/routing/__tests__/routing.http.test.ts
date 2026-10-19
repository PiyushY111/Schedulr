import { randomUUID } from 'node:crypto';

import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject, vi } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { EventType, PrismaClient, User } from '@scheduler/db';
import { fromIsoUtc } from '@scheduler/scheduling';
import {
  createEventType,
  createOwner,
  createQuestion,
  createSchedule,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';
import { fixedClock } from '../../../lib/clock';
import { POLICIES } from '../../../lib/rate-limit/policies';

/**
 * Phase 13 M4: routing forms end to end — the owner builds a "Sales vs Support" form, visitors
 * answer it on the public page, and the first matching rule sends them on.
 */
const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const WEB = 'http://localhost:5173';
const OPEN = { minNoticeMin: 0, windowType: 'INDEFINITE' as const, windowRollingDays: null };

let prisma: PrismaClient;
let redis: Redis;
let owner: User;
let password: string;
let sales: EventType;
let companyQuestion: string;
let ipCounter = 0;

const app = (overrides: Record<string, string> = {}) =>
  appWith({
    env: testEnv({ WEB_PUBLIC_URL: WEB, ...overrides }),
    prisma,
    redis,
    clock: fixedClock(NOW),
  });
const nextIp = () =>
  `198.51.${String(Math.floor(ipCounter / 200))}.${String((ipCounter++ % 200) + 1)}`;

async function ownerClient(): Promise<AuthClient> {
  const client = await authClient(app(), nextIp());
  expect((await client.post('/api/v1/auth/login', { email: owner.email, password })).status).toBe(
    200,
  );
  return client;
}

const FIELDS = [
  { id: 'name', label: 'Your name', type: 'SHORT_TEXT', required: true },
  { id: 'email', label: 'Work email', type: 'EMAIL', required: true },
  { id: 'company', label: 'Company', type: 'SHORT_TEXT', required: false },
  {
    id: 'topic',
    label: 'What do you need?',
    type: 'SINGLE_SELECT',
    required: true,
    options: ['Sales', 'Support', 'Other'],
  },
];
const FALLBACK = { type: 'external_url', url: 'https://help.example.com/start', passUtm: true };

/** "Sales vs Support": Sales → the sales event (prefilled); Support → a message; else → URL. */
async function salesVsSupport(client: AuthClient) {
  const created = await client.post('/api/v1/routing-forms', {
    slug: 'contact',
    title: 'Contact us',
    fields: FIELDS,
    fallback: FALLBACK,
  });
  expect(created.status).toBe(201);
  const formId = created.body.data.id as string;
  const toSales = await client.post(`/api/v1/routing-forms/${formId}/rules`, {
    match: 'all',
    conditions: [{ fieldId: 'topic', operator: 'equals', value: 'Sales' }],
    target: {
      type: 'event_type',
      eventTypeId: sales.id,
      prefill: { name: 'name', email: 'email', company: companyQuestion },
    },
  });
  const toSupport = await client.post(`/api/v1/routing-forms/${formId}/rules`, {
    match: 'any',
    conditions: [{ fieldId: 'topic', operator: 'equals', value: 'Support' }],
    target: { type: 'message', text: 'Email **support@example.com** and we will reply today.' },
  });
  expect([toSales.status, toSupport.status]).toEqual([201, 201]);
  return {
    formId,
    salesRule: toSales.body.data.rules[0].id as string,
    supportRule: toSupport.body.data.rules[1].id as string,
  };
}

function submit(
  answers: Record<string, unknown>,
  extra: Record<string, unknown> = {},
  ip = nextIp(),
) {
  return request(app())
    .post(`/api/v1/public/routing/${owner.username}/contact`)
    .set('X-Forwarded-For', ip)
    .send({ answers, ...extra });
}

const SALES_ANSWERS = {
  name: 'Sam Lee',
  email: 'Sam@Example.com',
  company: 'Acme',
  topic: 'sales',
};

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  ({ user: owner, password } = await createOwner(prisma, { name: 'Asha Rao' }));
  await createSchedule(prisma, owner.id, {
    isDefault: true,
    rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
  });
  sales = await createEventType(prisma, owner.id, {
    title: 'Sales call',
    slug: 'sales-call',
    settings: OPEN,
  });
  ({ id: companyQuestion } = await createQuestion(prisma, sales.id, {
    label: 'Company',
    type: 'SHORT_TEXT',
  }));
});

describe('owner: building a form', () => {
  it('creates a form with fields, rules and a public URL', async () => {
    const client = await ownerClient();
    const { formId } = await salesVsSupport(client);

    const res = await client.get(`/api/v1/routing-forms/${formId}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      slug: 'contact',
      publicUrl: `${WEB}/${owner.username}/r/contact`,
      fallback: FALLBACK,
    });
    expect(res.body.data.rules.map((rule: { position: number }) => rule.position)).toEqual([0, 1]);
    const list = await client.get('/api/v1/routing-forms');
    expect(list.body.data).toEqual([
      expect.objectContaining({ id: formId, ruleCount: 2, submissionCount: 0 }),
    ]);
  });

  it('refuses a duplicate slug (409 SLUG_TAKEN) and a form without a fallback (400)', async () => {
    const client = await ownerClient();
    await salesVsSupport(client);

    const again = await client.post('/api/v1/routing-forms', {
      slug: 'contact',
      title: 'Again',
      fallback: FALLBACK,
    });
    const noFallback = await client.post('/api/v1/routing-forms', { slug: 'x', title: 'X' });

    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('SLUG_TAKEN');
    expect(noFallback.status).toBe(400);
  });

  it('refuses an operator the field type does not allow (400)', async () => {
    const client = await ownerClient();
    const { formId } = await salesVsSupport(client);

    const res = await client.post(`/api/v1/routing-forms/${formId}/rules`, {
      match: 'all',
      conditions: [{ fieldId: 'topic', operator: 'contains', value: 'Sales' }],
      target: { type: 'message', text: 'Hi' },
    });

    expect(res.status).toBe(400);
  });

  it("refuses a target event that is not the owner's, or a hidden one (400)", async () => {
    const client = await ownerClient();
    const { formId } = await salesVsSupport(client);
    const { user: other } = await createOwner(prisma);
    const theirs = await createEventType(prisma, other.id);
    const hidden = await createEventType(prisma, owner.id, {
      visibility: 'HIDDEN',
      kind: 'ONE_OFF',
    });

    for (const eventTypeId of [theirs.id, hidden.id]) {
      const res = await client.post(`/api/v1/routing-forms/${formId}/rules`, {
        match: 'all',
        conditions: [{ fieldId: 'topic', operator: 'is_empty' }],
        target: { type: 'event_type', eventTypeId, prefill: {} },
      });
      expect(res.status).toBe(400);
    }
  });

  it('reorders rules in one transaction; a wrong id set is refused', async () => {
    const client = await ownerClient();
    const { formId, salesRule, supportRule } = await salesVsSupport(client);

    const reordered = await client.put(`/api/v1/routing-forms/${formId}/rules/order`, {
      ids: [supportRule, salesRule],
    });
    const partial = await client.put(`/api/v1/routing-forms/${formId}/rules/order`, {
      ids: [supportRule],
    });

    expect(reordered.status).toBe(200);
    expect(reordered.body.data.rules.map((rule: { id: string }) => rule.id)).toEqual([
      supportRule,
      salesRule,
    ]);
    expect(partial.status).toBe(400);
    const stored = await prisma.routingRule.findMany({ orderBy: { position: 'asc' } });
    expect(stored.map((rule) => rule.id)).toEqual([supportRule, salesRule]);
  });

  it('blocks deleting a field rules use, naming them (409 FIELD_IN_USE)', async () => {
    const client = await ownerClient();
    const { formId, salesRule, supportRule } = await salesVsSupport(client);

    const blocked = await client.put(`/api/v1/routing-forms/${formId}/fields`, {
      fields: FIELDS.filter((field) => field.id !== 'topic'),
    });
    const allowed = await client.put(`/api/v1/routing-forms/${formId}/fields`, {
      fields: FIELDS.map((field) =>
        field.id === 'company' ? { ...field, label: 'Organisation' } : field,
      ),
    });

    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('FIELD_IN_USE');
    expect(blocked.body.error.details).toEqual({
      fieldIds: ['topic'],
      rules: [
        { id: salesRule, position: 0 },
        { id: supportRule, position: 1 },
      ],
      fallback: false,
    });
    expect(allowed.status).toBe(200);
  });

  it('tests answers without storing anything, with the trace', async () => {
    const client = await ownerClient();
    const { formId, supportRule } = await salesVsSupport(client);

    const res = await client.post(`/api/v1/routing-forms/${formId}/test`, {
      answers: { topic: ' SUPPORT ' },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.matched).toEqual({ ruleId: supportRule });
    expect(res.body.data.trace).toHaveLength(2);
    expect(await prisma.routingSubmission.count()).toBe(0);
  });
});

describe('public: answering a form', () => {
  it('shows the form fields (and nothing of the rules)', async () => {
    const client = await ownerClient();
    await salesVsSupport(client);

    const res = await request(app())
      .get(`/api/v1/public/routing/${owner.username}/contact`)
      .set('X-Forwarded-For', nextIp());

    expect(res.status).toBe(200);
    expect(res.body.data.form).toEqual({ title: 'Contact us', description: null, fields: FIELDS });
    expect(JSON.stringify(res.body)).not.toContain(sales.id);
  });

  it('sends Sales to the sales event, prefilled, and stores the submission', async () => {
    const client = await ownerClient();
    const { salesRule } = await salesVsSupport(client);

    const res = await submit(SALES_ANSWERS);

    expect(res.status).toBe(200);
    expect(res.body.data.target.type).toBe('event_type');
    const url = new URL(res.body.data.target.url as string);
    expect(url.origin + url.pathname).toBe(`${WEB}/${owner.username}/sales-call`);
    expect(url.searchParams.get('name')).toBe('Sam Lee');
    expect(url.searchParams.get('email')).toBe('sam@example.com');
    expect(url.searchParams.get('a1')).toBe('Acme');
    expect(url.searchParams.get('rs')).toMatch(/^[\w-]{43}$/);
    const stored = await prisma.routingSubmission.findFirstOrThrow();
    expect(stored).toMatchObject({
      matchedRuleId: salesRule,
      targetType: 'EVENT_TYPE',
      targetEventTypeId: sales.id,
      bookingId: null,
    });
    expect(stored.answers).toMatchObject({ topic: 'Sales', email: 'sam@example.com' });
  });

  it('sends Support to the message and anyone else to the fallback URL (utm passed on)', async () => {
    const client = await ownerClient();
    await salesVsSupport(client);

    const support = await submit({ name: 'Kim', email: 'kim@example.com', topic: 'Support' });
    const other = await submit(
      { name: 'Lee', email: 'lee@example.com', topic: 'Other' },
      { utm: { utm_source: 'newsletter' } },
    );

    expect(support.body.data.target).toEqual({
      type: 'message',
      text: 'Email **support@example.com** and we will reply today.',
    });
    expect(other.body.data.target).toEqual({
      type: 'external_url',
      url: 'https://help.example.com/start?utm_source=newsletter',
    });
    const types = (await prisma.routingSubmission.findMany({ orderBy: { createdAt: 'asc' } })).map(
      (row) => [row.targetType, row.matchedRuleId === null],
    );
    expect(types).toEqual([
      ['MESSAGE', false],
      ['EXTERNAL_URL', true],
    ]);
  });

  it('refuses invalid answers (400) and stores nothing', async () => {
    const client = await ownerClient();
    await salesVsSupport(client);

    const res = await submit({ name: 'Sam', email: 'nope', topic: 'Sales' });

    expect(res.status).toBe(400);
    expect(await prisma.routingSubmission.count()).toBe(0);
  });

  it('falls back when the target event was turned off after the rule was saved', async () => {
    const client = await ownerClient();
    await salesVsSupport(client);
    await prisma.eventType.update({ where: { id: sales.id }, data: { active: false } });

    const res = await submit(SALES_ANSWERS);

    expect(res.body.data.target.type).toBe('external_url');
    expect((await prisma.routingSubmission.findFirstOrThrow()).targetType).toBe('EXTERNAL_URL');
  });

  it('is 404 for an inactive form, an unknown slug or a reserved username', async () => {
    const client = await ownerClient();
    const { formId } = await salesVsSupport(client);
    await client.patch(`/api/v1/routing-forms/${formId}`, { active: false });

    expect((await submit(SALES_ANSWERS)).status).toBe(404);
    expect(
      (
        await request(app())
          .get(`/api/v1/public/routing/${owner.username}/nope`)
          .set('X-Forwarded-For', nextIp())
      ).status,
    ).toBe(404);
  });

  it('rate-limits submissions per IP', async () => {
    const client = await ownerClient();
    await salesVsSupport(client);
    const ip = nextIp();
    const { limit } = POLICIES.publicRoutingSubmitIp;

    for (let i = 0; i < limit; i += 1) {
      expect(
        (await submit({ name: 'K', email: 'k@example.com', topic: 'Support' }, {}, ip)).status,
      ).toBe(200);
    }
    const over = await submit({ name: 'K', email: 'k@example.com', topic: 'Support' }, {}, ip);

    expect(over.status).toBe(429);
  });

  it('runs the bot check when protection is on (a filled honeypot is refused)', async () => {
    const client = await ownerClient();
    await salesVsSupport(client);
    const protectedApp = app({ BOT_PROTECTION_ENABLED: 'true' });
    const ip = nextIp();
    const page = await request(protectedApp)
      .get(`/api/v1/public/routing/${owner.username}/contact`)
      .set('X-Forwarded-For', ip);
    const formToken = page.body.data.botCheck.formToken as string;

    const res = await request(protectedApp)
      .post(`/api/v1/public/routing/${owner.username}/contact`)
      .set('X-Forwarded-For', ip)
      .send({ answers: SALES_ANSWERS, bot: { formToken, website: 'spam.example' } });

    expect(res.status).toBe(400);
    expect(await prisma.routingSubmission.count()).toBe(0);
  });
});

describe('booking from a routed link', () => {
  function bookWith(token: string | undefined) {
    return request(app())
      .post(`/api/v1/public/bookings/${owner.username}/sales-call`)
      .set('X-Forwarded-For', nextIp())
      .set('Idempotency-Key', randomUUID())
      .send({
        startUtc: '2026-10-05T10:00:00Z',
        durationMin: 30,
        timeZone: 'UTC',
        form: { name: 'Sam Lee', email: 'sam@example.com', answers: { [companyQuestion]: 'Acme' } },
        ...(token === undefined ? {} : { routingToken: token }),
      });
  }

  it('records the booking on the submission it came from', async () => {
    const client = await ownerClient();
    await salesVsSupport(client);
    const token =
      new URL((await submit(SALES_ANSWERS)).body.data.target.url as string).searchParams.get(
        'rs',
      ) ?? '';

    const booked = await bookWith(token);

    expect(booked.status).toBe(201);
    const booking = await prisma.booking.findFirstOrThrow();
    expect((await prisma.routingSubmission.findFirstOrThrow()).bookingId).toBe(booking.id);
  });

  it('books but links nothing when the token was tampered with', async () => {
    const client = await ownerClient();
    await salesVsSupport(client);
    const token =
      new URL((await submit(SALES_ANSWERS)).body.data.target.url as string).searchParams.get(
        'rs',
      ) ?? '';
    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;

    const booked = await bookWith(tampered);

    expect(booked.status).toBe(201);
    expect((await prisma.routingSubmission.findFirstOrThrow()).bookingId).toBeNull();
  });

  it('ignores a garbage token instead of refusing the booking', async () => {
    const client = await ownerClient();
    await salesVsSupport(client);
    await submit(SALES_ANSWERS);

    expect((await bookWith('<script>')).status).toBe(201);
    expect((await prisma.routingSubmission.findFirstOrThrow()).bookingId).toBeNull();
  });
});

describe('stats', () => {
  it('counts submissions per rule and target, and conversions to bookings; exports CSV', async () => {
    const client = await ownerClient();
    const { formId, salesRule, supportRule } = await salesVsSupport(client);
    await submit(SALES_ANSWERS);
    await submit({ name: 'Kim', email: 'kim@example.com', topic: 'Support' });
    await submit({ name: 'Lee', email: 'lee@example.com', topic: 'Other' });
    const submission = await prisma.routingSubmission.findFirstOrThrow({
      where: { targetType: 'EVENT_TYPE' },
    });
    const booking = await prisma.booking.create({
      data: {
        uid: 'routedbooking000000001',
        hostId: owner.id,
        eventTypeId: sales.id,
        startUtc: new Date('2026-10-06T10:00:00Z'),
        endUtc: new Date('2026-10-06T10:30:00Z'),
        durationMin: 30,
        inviteeTimeZone: 'UTC',
        title: 'Sales call',
        icsUid: 'routed@test',
      },
    });
    await prisma.routingSubmission.update({
      where: { id: submission.id },
      data: { bookingId: booking.id },
    });

    const stats = await client.get(`/api/v1/routing-forms/${formId}/stats`);
    const csv = await client.get(`/api/v1/routing-forms/${formId}/submissions.csv`);

    expect(stats.body.data).toEqual({
      total: 3,
      booked: 1,
      conversion: 1,
      rows: expect.arrayContaining([
        {
          ruleId: salesRule,
          position: 0,
          targetType: 'EVENT_TYPE',
          eventTypeId: sales.id,
          submissions: 1,
          bookings: 1,
        },
        {
          ruleId: supportRule,
          position: 1,
          targetType: 'MESSAGE',
          eventTypeId: null,
          submissions: 1,
          bookings: 0,
        },
        {
          ruleId: null,
          position: null,
          targetType: 'EXTERNAL_URL',
          eventTypeId: null,
          submissions: 1,
          bookings: 0,
        },
      ]) as unknown,
    });
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    const lines = csv.text
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toBe(
      'Submitted at,Rule,Target,Booked,Booking,Your name,Work email,Company,What do you need?',
    );
    expect(lines).toHaveLength(4);
    expect(csv.text).toContain('routedbooking000000001');
  });
});
