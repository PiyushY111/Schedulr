import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, inject } from 'vitest';

import { createPrismaClient } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import {
  createAttendee,
  createBooking,
  createEventType,
  createOwner,
  flushTestRedis,
  truncateAll,
} from '@scheduler/testing';

import { authClient } from '../../../__tests__/auth-client';
import type { AuthClient } from '../../../__tests__/auth-client';
import { appWith, testEnv } from '../../../__tests__/helpers';

const EMAIL = 'jane@example.com';
const PASSWORD = 'violet-teapot-orbit-42';
const MISSING = '00000000-0000-4000-8000-000000000000';

let prisma: PrismaClient;
let redis: Redis;
let ownerId: string;
let eventTypeId: string;
let path: string;
const app = () => appWith({ env: testEnv(), prisma, redis });

beforeAll(() => {
  prisma = createPrismaClient({ url: inject('databaseUrl') });
  redis = new Redis(inject('redisUrl'));
});

afterAll(async () => {
  await prisma.$disconnect();
  await redis.quit();
});

beforeEach(async () => {
  await truncateAll(prisma);
  await flushTestRedis(redis);
  ({
    user: { id: ownerId },
  } = await createOwner(prisma, { email: EMAIL, password: PASSWORD }));
  ({ id: eventTypeId } = await createEventType(prisma, ownerId));
  path = `/api/v1/event-types/${eventTypeId}/questions`;
});

async function owner(): Promise<AuthClient> {
  const client = await authClient(app());
  await client.post('/api/v1/auth/login', { email: EMAIL, password: PASSWORD });
  return client;
}

const topic = { type: 'SHORT_TEXT', label: 'What should we talk about?', required: true };
const colour = { type: 'SINGLE_SELECT', label: 'Favourite colour', options: ['Red', 'Blue'] };

describe('questions API', () => {
  it('starts empty, and PUT stores the ordered list', async () => {
    const client = await owner();
    expect((await client.get(path)).body.data).toEqual([]);

    const res = await client.put(path, { questions: [topic, colour] });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject([
      {
        type: 'SHORT_TEXT',
        label: 'What should we talk about?',
        required: true,
        options: [],
        helpText: null,
        position: 0,
      },
      { type: 'SINGLE_SELECT', options: ['Red', 'Blue'], required: false, position: 1 },
    ]);
    expect((await client.get(path)).body.data).toEqual(res.body.data);
  });

  it('reorders, edits and deactivates in one replace; old answers stay readable', async () => {
    const client = await owner();
    const [first, second] = (await client.put(path, { questions: [topic, colour] })).body.data as {
      id: string;
    }[];
    const booking = await createBooking(prisma, { hostId: ownerId, eventTypeId });
    await createAttendee(prisma, booking.id);
    await prisma.answer.create({
      data: {
        bookingId: booking.id,
        questionId: first?.id ?? '',
        value: 'Roadmap',
        labelSnapshot: topic.label,
      },
    });

    const res = await client.put(path, {
      questions: [
        { ...colour, id: second?.id, label: 'Colour' },
        { type: 'CHECKBOX', label: 'I agree', required: true },
      ],
    });

    expect(res.body.data).toMatchObject([
      { id: second?.id, label: 'Colour', position: 0 },
      { type: 'CHECKBOX', position: 1 },
    ]);
    const removed = await prisma.question.findUniqueOrThrow({ where: { id: first?.id ?? '' } });
    expect(removed.active).toBe(false);
    expect(await prisma.answer.findFirstOrThrow({ include: { question: true } })).toMatchObject({
      value: 'Roadmap',
      question: { label: topic.label },
    });
  });

  it('refuses an id from another event type, keeping the list as it was', async () => {
    const client = await owner();
    const other = await createEventType(prisma, ownerId);
    const [foreign] = (
      await client.put(`/api/v1/event-types/${other.id}/questions`, { questions: [topic] })
    ).body.data as { id: string }[];
    await client.put(path, { questions: [colour] });

    const res = await client.put(path, { questions: [topic, { ...colour, id: foreign?.id }] });

    expect(res.status).toBe(400);
    expect(res.body.error.details.body.issues[0].path).toEqual(['questions', 1, 'id']);
    expect((await client.get(path)).body.data).toMatchObject([{ label: 'Favourite colour' }]);
  });

  it('allows at most 20 questions and validates each', async () => {
    const client = await owner();

    expect(
      (await client.put(path, { questions: Array.from({ length: 21 }, () => topic) })).status,
    ).toBe(400);
    const res = await client.put(path, { questions: [{ type: 'SINGLE_SELECT', label: 'Pick' }] });
    expect(res.body.error.details.body.issues[0].path).toEqual(['questions', 0, 'options']);
  });

  it('answers 404 for an unknown or deleted event type', async () => {
    const client = await owner();
    await prisma.eventType.update({ where: { id: eventTypeId }, data: { deletedAt: new Date() } });

    expect((await client.get(`/api/v1/event-types/${MISSING}/questions`)).status).toBe(404);
    expect((await client.get(path)).status).toBe(404);
    expect((await client.put(path, { questions: [] })).status).toBe(404);
  });

  it('needs the owner session and a CSRF token', async () => {
    const anonymous = await authClient(app());
    expect((await anonymous.get(path)).status).toBe(401);

    const client = await owner();
    const noCsrf = await client.agent
      .put(path)
      .set('X-Forwarded-For', '203.0.113.10')
      .send({ questions: [] });
    expect(noCsrf.status).toBe(403);
  });
});
