import { readFileSync } from 'node:fs';

import type { PrismaClient } from '@scheduler/db';
import {
  createCoHost,
  createEventType,
  createOwner,
  createQuestion,
  createSchedule,
} from '@scheduler/testing';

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
  /** Phase 13 M3: a round-robin pool of the owner and their co-host (equal weights). */
  poolEventSlug: string;
  coHostEmail: string;
  coHostPassword: string;
  /** Phase 13 M5: an event that may be booked weekly, up to 6 times. */
  recurringEventSlug: string;
  /** Phase 13 M6: a one-on-one event whose full times can be waited for. */
  waitlistEventSlug: string;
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
  // Phase 13: a co-host in the owner's team, with their own Mon–Fri hours.
  const coHost = await createCoHost(prisma, user.id, {
    name: 'Alex Cohost',
    username: 'alex',
    email: 'alex@example.test',
    timeZone: 'Asia/Kolkata',
  });
  await createSchedule(prisma, coHost.user.id, {
    isDefault: true,
    timeZone: 'Asia/Kolkata',
    rules: WEEKDAYS.map((weekday) => ({ weekday, startMinute: NINE, endMinute: FIVE_PM })),
  });
  const open = { minNoticeMin: 60, windowType: 'ROLLING' as const, windowRollingDays: 60 };
  const place = [{ kind: 'in_person' as const, address: 'Koramangala office, Bengaluru' }];
  const pool = await createEventType(prisma, user.id, {
    slug: 'pool',
    title: 'Sales pool',
    kind: 'ROUND_ROBIN',
    durations: [30],
    defaultDuration: 30,
    locations: place,
    settings: open,
  });
  // Both hosts on every booking (the k6 run books it beside the pool).
  const collective = await createEventType(prisma, user.id, {
    slug: 'team-intro',
    title: 'Team intro',
    kind: 'COLLECTIVE',
    durations: [30],
    defaultDuration: 30,
    locations: place,
    settings: open,
  });
  await prisma.hostAssignment.createMany({
    data: [pool.id, collective.id].flatMap((eventTypeId) => [
      { eventTypeId, userId: user.id },
      { eventTypeId, userId: coHost.user.id },
    ]),
  });
  const recurring = await createEventType(prisma, user.id, {
    slug: 'mentoring',
    title: 'Weekly mentoring',
    durations: [30],
    defaultDuration: 30,
    locations: place,
    settings: {
      ...open,
      windowRollingDays: 90,
      recurringEnabled: true,
      recurringFreqs: ['WEEKLY'],
      recurringMaxCount: 6,
    },
  });
  const waitlisted = await createEventType(prisma, user.id, {
    slug: 'office-hours',
    title: 'Office hours',
    durations: [30],
    defaultDuration: 30,
    locations: place,
    settings: { ...open, waitlistEnabled: true },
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
    poolEventSlug: pool.slug,
    coHostEmail: coHost.user.email,
    coHostPassword: coHost.password,
    recurringEventSlug: recurring.slug,
    waitlistEventSlug: waitlisted.slug,
  };
}

export function readSeed(): Seed {
  return JSON.parse(readFileSync(SEED_FILE, 'utf8')) as Seed;
}
