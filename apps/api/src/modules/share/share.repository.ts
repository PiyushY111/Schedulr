import type { Database } from '../../lib/db';

/** What a share card shows about an event: nothing private, nothing about invitees. */
export interface EventCard {
  username: string;
  slug: string;
  title: string;
  description: string | null;
  durations: number[];
  locations: unknown;
  /** SECRET: reachable by its link, but never described to crawlers. */
  secret: boolean;
  seatLimit: number | null;
  hostName: string;
}

export interface ProfileCard {
  username: string;
  name: string;
  bio: string | null;
}

/** Phase 12 M5: the share module's only Prisma caller (public, live, verified owners only). */
export function createShareRepository(prisma: Database) {
  return {
    async eventCard(username: string, slug: string): Promise<EventCard | null> {
      const row = await prisma.eventType.findFirst({
        where: {
          slug,
          active: true,
          deletedAt: null,
          visibility: { not: 'HIDDEN' },
          owner: { username, emailVerifiedAt: { not: null } },
        },
        select: {
          slug: true,
          title: true,
          description: true,
          durations: true,
          locations: true,
          visibility: true,
          owner: { select: { name: true, username: true } },
          settings: { select: { seatLimit: true } },
        },
      });
      if (row === null) return null;
      return {
        username: row.owner.username,
        slug: row.slug,
        title: row.title,
        description: row.description,
        durations: row.durations,
        locations: row.locations,
        secret: row.visibility === 'SECRET',
        seatLimit: row.settings?.seatLimit ?? null,
        hostName: row.owner.name,
      };
    },

    async profileCard(username: string): Promise<ProfileCard | null> {
      return prisma.user.findFirst({
        // Phase 13 (D1): co-hosts have no public page to share.
        where: { username, emailVerifiedAt: { not: null }, role: 'OWNER', deactivatedAt: null },
        select: { username: true, name: true, bio: true },
      });
    },
  };
}

export type ShareRepository = ReturnType<typeof createShareRepository>;
