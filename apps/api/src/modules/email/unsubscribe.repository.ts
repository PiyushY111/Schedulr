import type { Database } from '../../lib/db';

/** Reminder opt-outs (Phase 7 M6). Prisma lives only here in this module. */
export function createUnsubscribeRepository(prisma: Database) {
  return {
    /**
     * Records `Suppression(email, REMINDER, UNSUBSCRIBE)`. Idempotent: a second click (or a mail
     * provider's one-click POST after the user's own) changes nothing.
     */
    async suppressReminders(email: string): Promise<void> {
      await prisma.suppression.upsert({
        where: { email_scope: { email, scope: 'REMINDER' } },
        create: {
          email,
          scope: 'REMINDER',
          reason: 'UNSUBSCRIBE',
          detail: { via: 'list-unsubscribe' },
        },
        update: {},
      });
    },
  };
}

export type UnsubscribeRepository = ReturnType<typeof createUnsubscribeRepository>;
