import { fromDbInstant, toDbInstant } from '@scheduler/scheduling';
import type { EpochMs, Interval } from '@scheduler/scheduling';
import { digestSettingsOf } from '@scheduler/shared';

import type { Database } from '../../lib/db';
import { locationSnapshotOf } from '../booking-effects/repository';

import type { DigestMeetingRow, DigestOwner, DigestRepository, WeekStats } from './digests';

/** A digest lists at most this many meetings (the template's limit); the rest is in the app. */
const MEETINGS_MAX = 100;
const ACTIVE = ['PENDING', 'CONFIRMED'] as const;

const ownerSelect = {
  id: true,
  name: true,
  email: true,
  timeZone: true,
  timeFormat: true,
  notificationPreference: {
    select: {
      agendaEnabled: true,
      agendaLocalTime: true,
      agendaSkipEmpty: true,
      weeklyEnabled: true,
      weeklyWeekday: true,
      weeklyLocalTime: true,
    },
  },
} as const;

interface OwnerRow {
  id: string;
  name: string;
  email: string;
  timeZone: string;
  timeFormat: 'H12' | 'H24';
  notificationPreference: Parameters<typeof digestSettingsOf>[0];
}

const ownerOf = (row: OwnerRow): DigestOwner => ({
  id: row.id,
  name: row.name,
  email: row.email,
  timeZone: row.timeZone,
  timeFormat: row.timeFormat,
  settings: digestSettingsOf(row.notificationPreference),
});

const within = (range: Interval) => ({ gte: toDbInstant(range.start), lt: toDbInstant(range.end) });

/** Prisma side of the Phase 10 M5 digests. */
export function createDigestRepository(prisma: Database): DigestRepository {
  return {
    async owner(userId) {
      const row = await prisma.user.findUnique({ where: { id: userId }, select: ownerSelect });
      return row === null ? null : ownerOf(row);
    },

    async owners() {
      const rows = await prisma.user.findMany({ where: { role: 'OWNER' }, select: ownerSelect });
      return rows.map(ownerOf);
    },

    async meetings(userId, range): Promise<DigestMeetingRow[]> {
      const rows = await prisma.booking.findMany({
        where: { hostId: userId, status: 'CONFIRMED', startUtc: within(range) },
        orderBy: { startUtc: 'asc' },
        take: MEETINGS_MAX,
        select: {
          uid: true,
          title: true,
          startUtc: true,
          endUtc: true,
          location: true,
          meetingUrl: true,
          attendees: {
            where: { isGuest: false },
            select: { name: true },
            orderBy: { name: 'asc' },
            take: 1,
          },
        },
      });
      return rows.map((row) => ({
        uid: row.uid,
        title: row.title,
        inviteeName: row.attendees[0]?.name ?? 'Invitee',
        start: fromDbInstant(row.startUtc),
        end: fromDbInstant(row.endUtc),
        location: locationSnapshotOf(row.location),
        meetingUrl: row.meetingUrl,
      }));
    },

    async attention(userId, now: EpochMs) {
      const upcoming = {
        hostId: userId,
        status: { in: [...ACTIVE] },
        endUtc: { gt: toDbInstant(now) },
      };
      const [needsAttention, emailIssues] = await Promise.all([
        prisma.booking.count({ where: { ...upcoming, needsAttention: { not: null } } }),
        prisma.booking.count({ where: { ...upcoming, emailIssue: { not: null } } }),
      ]);
      return { needsAttention, emailIssues };
    },

    async weekStats(userId, range, now: EpochMs): Promise<WeekStats> {
      // Meetings that took place: confirmed, started in the week and before now.
      const held = {
        hostId: userId,
        status: 'CONFIRMED' as const,
        startUtc: { ...within(range), lt: toDbInstant(Math.min(range.end, now)) },
      };
      const [meetings, cancellations, reschedules, noShows] = await Promise.all([
        prisma.booking.aggregate({
          where: held,
          _count: { _all: true },
          _sum: { durationMin: true },
        }),
        prisma.booking.count({
          where: { hostId: userId, status: 'CANCELLED', cancelledAt: within(range) },
        }),
        prisma.booking.count({
          where: { hostId: userId, rescheduledFromId: { not: null }, createdAt: within(range) },
        }),
        prisma.booking.count({ where: { ...held, attendees: { some: { noShow: true } } } }),
      ]);
      return {
        meetings: meetings._count._all,
        cancellations,
        reschedules,
        noShows,
        meetingMinutes: meetings._sum.durationMin ?? 0,
      };
    },
  };
}
