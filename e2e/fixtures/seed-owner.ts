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
  /** Phase 12: a group event (GROUP_SEATS seats per time). */
  groupEventSlug: string;
  groupEventTitle: string;
  /** Phase 12 M2: an event whose bookings wait for the owner's approval. */
  approvalEventSlug: string;
  approvalEventTitle: string;
}

const WEEKDAYS = [1, 2, 3, 4, 5];
const NINE = 9 * 60;
const FIVE_PM = 17 * 60;
export const GROUP_SEATS = 3;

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
  // Phase 12: titles must not contain "Intro call" (other specs pick that event by title).
  const group = await createEventType(prisma, user.id, {
    slug: 'workshop',
    title: 'Group workshop',
    kind: 'GROUP',
    durations: [60],
    defaultDuration: 60,
    locations: [{ kind: 'in_person', address: 'Koramangala office, Bengaluru' }],
    settings: {
      minNoticeMin: 60,
      windowType: 'ROLLING',
      windowRollingDays: 60,
      seatLimit: GROUP_SEATS,
    },
  });
  const screened = await createEventType(prisma, user.id, {
    slug: 'screened',
    title: 'Request a chat',
    durations: [30],
    defaultDuration: 30,
    locations: [{ kind: 'in_person', address: 'Koramangala office, Bengaluru' }],
    settings: {
      minNoticeMin: 60,
      windowType: 'ROLLING',
      windowRollingDays: 60,
      requiresApproval: true,
    },
  });
  return {
    username: user.username,
    ownerName: user.name,
    email: user.email,
    password,
    eventSlug: event.slug,
    eventTitle: event.title,
    groupEventSlug: group.slug,
    groupEventTitle: group.title,
    approvalEventSlug: screened.slug,
    approvalEventTitle: screened.title,
  };
}

export function readSeed(): Seed {
  return JSON.parse(readFileSync(SEED_FILE, 'utf8')) as Seed;
}
