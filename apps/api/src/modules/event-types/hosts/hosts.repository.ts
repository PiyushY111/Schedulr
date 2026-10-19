import type { EventKind } from '@scheduler/db';

/** Every kind but ONE_OFF (hidden events have no hosts tab). */
type ListedKind = Exclude<EventKind, 'ONE_OFF'>;

import type { Database } from '../../../lib/db';

export interface HostRow {
  userId: string;
  name: string;
  email: string;
  avatarPublicId: string | null;
  role: 'OWNER' | 'CO_HOST';
  /** The assignment is active and the user can still host (not a removed co-host). */
  active: boolean;
  priority: number;
  weight: number;
}

export interface NewAssignment {
  userId: string;
  priority?: number | undefined;
  weight?: number | undefined;
}

/** Live, bookable-by-slug events only: one-off and deleted events have no hosts to set. */
const editable = { deletedAt: null, kind: { not: 'ONE_OFF' as const } };

export function createHostsRepository(prisma: Database) {
  return {
    async findEvent(ownerId: string, eventTypeId: string): Promise<{ kind: ListedKind } | null> {
      const row = await prisma.eventType.findFirst({
        where: { id: eventTypeId, ownerId, ...editable },
        select: { kind: true },
      });
      // `editable` already leaves ONE_OFF out.
      return row === null || row.kind === 'ONE_OFF' ? null : { kind: row.kind };
    },

    /** Who may host the owner's events: the owner and their active co-hosts. */
    async teamMemberIds(ownerId: string): Promise<Set<string>> {
      const rows = await prisma.user.findMany({
        where: {
          deactivatedAt: null,
          OR: [
            { id: ownerId, role: 'OWNER' },
            { teamOwnerId: ownerId, role: 'CO_HOST' },
          ],
        },
        select: { id: true },
      });
      return new Set(rows.map((row) => row.id));
    },

    /** The event's assignments, the owner first, then by when they were added. */
    async list(eventTypeId: string): Promise<HostRow[]> {
      const rows = await prisma.hostAssignment.findMany({
        where: { eventTypeId },
        select: {
          userId: true,
          active: true,
          priority: true,
          weight: true,
          createdAt: true,
          user: {
            select: {
              name: true,
              email: true,
              avatarPublicId: true,
              role: true,
              deactivatedAt: true,
            },
          },
        },
        orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
      });
      return rows
        .map(({ user, ...row }) => ({
          userId: row.userId,
          name: user.name,
          email: user.email,
          avatarPublicId: user.avatarPublicId,
          role: user.role,
          active: row.active && user.deactivatedAt === null,
          priority: row.priority,
          weight: row.weight,
        }))
        .sort((a, b) => Number(b.role === 'OWNER') - Number(a.role === 'OWNER'));
    },

    /** Phase 13 M3 "Reset fairness": round robin counts only bookings created from now on. */
    async resetFairness(ownerId: string, eventTypeId: string, at: Date): Promise<boolean> {
      const { count } = await prisma.eventType.updateMany({
        where: { id: eventTypeId, ownerId, ...editable, kind: 'ROUND_ROBIN' },
        data: { roundRobinSince: at },
      });
      return count > 0;
    },

    /** Replaces every assignment and sets the kind, in one transaction. */
    async replace(
      eventTypeId: string,
      kind: 'ONE_ON_ONE' | 'COLLECTIVE' | 'ROUND_ROBIN',
      hosts: readonly NewAssignment[],
    ): Promise<void> {
      await prisma.$transaction([
        prisma.hostAssignment.deleteMany({ where: { eventTypeId } }),
        prisma.hostAssignment.createMany({
          data: hosts.map((host) => ({
            eventTypeId,
            userId: host.userId,
            ...(host.priority === undefined ? {} : { priority: host.priority }),
            ...(host.weight === undefined ? {} : { weight: host.weight }),
          })),
        }),
        prisma.eventType.update({ where: { id: eventTypeId }, data: { kind } }),
      ]);
    },
  };
}

export type HostsRepository = ReturnType<typeof createHostsRepository>;
