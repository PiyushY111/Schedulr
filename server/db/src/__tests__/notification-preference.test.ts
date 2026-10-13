import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import type { PrismaClient } from '../generated/prisma/client';
import { ensureNotificationPreference } from '../notification-preference';

describe('ensureNotificationPreference', () => {
  it('creates the default row once and never overwrites an existing one', async () => {
    const upsert = vi.fn(() => Promise.resolve({}));
    const prisma = { notificationPreference: { upsert } } as unknown as PrismaClient;

    await ensureNotificationPreference(prisma, 'owner-1');

    expect(upsert).toHaveBeenCalledWith({
      where: { userId: 'owner-1' },
      create: { userId: 'owner-1', channels: DEFAULT_NOTIFICATION_CHANNELS },
      update: {},
    });
  });
});
