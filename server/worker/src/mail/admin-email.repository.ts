import type { Database } from '../lib/db';

import type { ResendSource } from './admin-email';

/** Prisma side of the Phase 10 M6 resend: the stored message as it went out. */
export function createAdminEmailRepository(prisma: Database) {
  return {
    load: (messageId: string): Promise<ResendSource | null> =>
      prisma.emailMessage.findUnique({
        where: { id: messageId },
        select: {
          id: true,
          toEmail: true,
          toName: true,
          fromName: true,
          replyTo: true,
          subject: true,
          category: true,
          htmlBody: true,
          textBody: true,
          icsMethod: true,
          icsBody: true,
          unsubscribeToken: true,
          bookingId: true,
        },
      }),
  };
}
