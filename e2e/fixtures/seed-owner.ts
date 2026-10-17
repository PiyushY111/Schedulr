import { readFileSync } from 'node:fs';

import type { PrismaClient } from '@scheduler/db';
import { createEventType, createOwner, createQuestion, createSchedule } from '@scheduler/testing';

import { SEED_FILE } from '../env.ts';

export interface Seed {
  username: string;
  ownerName: string;
  email: string;
  password: string;
  eventSlug: string;
  eventTitle: string;
}

const WEEKDAYS = [1, 2, 3, 4, 5];
const NINE = 9 * 60;
const FIVE_PM = 17 * 60;

/** The owner of the happy path: a 30-minute event, Mon–Fri 09–17 in Asia/Kolkata. */
export async function seedOwner(prisma: PrismaClient): Promise<Seed> {
  const { user, password } = await createOwner(prisma, {
    name: 'Priya Host',
    username: 'priya',
    email: 'priya@example.test',
    timeZone: 'Asia/Kolkata',
    emailVerifiedAt: new Date(),
    // The operator account: the Email section (message log) is admin-only.
    isAdmin: true,
  });
  await createSchedule(prisma, user.id, {
    isDefault: true,
    timeZone: 'Asia/Kolkata',
    rules: WEEKDAYS.map((weekday) => ({ weekday, startMinute: NINE, endMinute: FIVE_PM })),
  });
  const event = await createEventType(prisma, user.id, {
    slug: 'intro',
    title: 'Intro call',
    durations: [30],
    defaultDuration: 30,
    locations: [{ kind: 'in_person', address: 'Koramangala office, Bengaluru' }],
    settings: { minNoticeMin: 60, windowType: 'ROLLING', windowRollingDays: 60 },
  });
  await createQuestion(prisma, event.id, { type: 'SHORT_TEXT', label: 'Company', required: true });
  return {
    username: user.username,
    ownerName: user.name,
    email: user.email,
    password,
    eventSlug: event.slug,
    eventTitle: event.title,
  };
}

export function readSeed(): Seed {
  return JSON.parse(readFileSync(SEED_FILE, 'utf8')) as Seed;
}
