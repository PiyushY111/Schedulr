import type { Database } from '../lib/db';

export interface Operator {
  id: string;
  email: string;
  name: string;
}

/**
 * Multi-user (2026-10-16): the operator accounts, who receive delivery alerts. Same rule as the
 * API's `lib/admin.ts`: flagged in the database, or a verified address listed in ADMIN_EMAILS.
 */
export function createOperatorsRepository(prisma: Database, adminEmails: readonly string[]) {
  return {
    list: (): Promise<Operator[]> =>
      prisma.user.findMany({
        where: {
          OR: [
            { isAdmin: true },
            { email: { in: [...adminEmails] }, emailVerifiedAt: { not: null } },
          ],
        },
        select: { id: true, email: true, name: true },
        orderBy: { createdAt: 'asc' },
      }),
  };
}
