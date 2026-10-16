import type { Database } from '../../lib/db';

export interface PushDeviceRow {
  id: string;
  endpoint: string;
  userAgent: string | null;
  lastSuccessAt: Date | null;
  createdAt: Date;
}

export interface NewPushSubscription {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
  expiresAt: Date | null;
}

export interface PushSubscriptionRepository {
  /** By endpoint: a browser re-subscribing (even for another account) replaces its row. */
  upsert: (subscription: NewPushSubscription) => Promise<PushDeviceRow>;
  removeByEndpoint: (userId: string, endpoint: string) => Promise<boolean>;
  removeById: (userId: string, id: string) => Promise<boolean>;
  list: (userId: string) => Promise<PushDeviceRow[]>;
}

const DEVICE_FIELDS = {
  id: true,
  endpoint: true,
  userAgent: true,
  lastSuccessAt: true,
  createdAt: true,
} as const;

/** Phase 10 M4: the owner's browsers (the only Prisma caller of this module). */
export function createPushSubscriptionRepository(prisma: Database): PushSubscriptionRepository {
  return {
    upsert: ({ endpoint, ...rest }) =>
      prisma.pushSubscription.upsert({
        where: { endpoint },
        create: { endpoint, ...rest },
        // New keys mean a new subscription: earlier failures no longer count.
        update: { ...rest, failureCount: 0 },
        select: DEVICE_FIELDS,
      }),

    removeByEndpoint: async (userId, endpoint) =>
      (await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } })).count > 0,

    removeById: async (userId, id) =>
      (await prisma.pushSubscription.deleteMany({ where: { userId, id } })).count > 0,

    list: (userId) =>
      prisma.pushSubscription.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: DEVICE_FIELDS,
      }),
  };
}
