import { Prisma } from '@scheduler/db';
import type { PrismaClient } from '@scheduler/db';
import { toDbInstant } from '@scheduler/scheduling/time';
import type { EpochMs } from '@scheduler/scheduling/time';

import { DedupeConflictError } from '../errors';
import type {
  DeliverableMessage,
  EmailStore,
  NewEvent,
  NewSuppression,
  SweepCandidate,
  TransitionPatch,
  TransitionRequest,
} from '../ports';
import { replacesSuppression } from '../suppression';

/**
 * EmailStore over Prisma (Phase 7 D2): the only engine file that touches the database
 * (dependency-cruiser rules `only-repositories-use-db` and `email-engine-store-isolated`).
 */

const UNIQUE_VIOLATION = 'P2002';
const SWEEPABLE = ['QUEUED', 'DEFERRED'] as const;

const toDate = (value: EpochMs | null) => (value === null ? null : toDbInstant(value));

/** `{ detail }` when there is one; Prisma inputs refuse an explicit `undefined`. */
const detailOf = (detail: NewEvent['detail']) =>
  detail === undefined ? {} : { detail: { ...detail } };

/** A unique violation on `email_messages.dedupe_key` (driver-adapter error shape, Prisma 7). */
function isDedupeClash(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== UNIQUE_VIOLATION) {
    return false;
  }
  return (
    JSON.stringify(error.meta ?? {}).includes('dedupe_key') || error.message.includes('dedupe')
  );
}

function patchData(patch: TransitionPatch = {}): Prisma.EmailMessageUpdateManyMutationInput {
  const { attempts, nextAttemptAt, firstAttemptAt, sentAt, lastResponse, mxHost, providerGroup } =
    patch;
  return {
    ...(attempts === undefined ? {} : { attempts }),
    ...(nextAttemptAt === undefined ? {} : { nextAttemptAt: toDate(nextAttemptAt) }),
    ...(firstAttemptAt === undefined ? {} : { firstAttemptAt: toDate(firstAttemptAt) }),
    ...(sentAt === undefined ? {} : { sentAt: toDate(sentAt) }),
    ...(lastResponse === undefined ? {} : { lastResponse }),
    ...(mxHost === undefined ? {} : { mxHost }),
    ...(providerGroup === undefined ? {} : { providerGroup }),
  };
}

const candidateSelect = { id: true, status: true, category: true } as const;

type Tx = Prisma.TransactionClient;

/** The compare-and-set status change plus its event; false when another worker won. */
async function casTransition(
  tx: Tx,
  { id, from, to, at, event, patch }: TransitionRequest,
): Promise<boolean> {
  const now = toDbInstant(at);
  // updateMany returns a count, not the row: 0 means another worker moved it first.
  // It also skips @updatedAt, so updatedAt is set here.
  const { count } = await tx.emailMessage.updateMany({
    where: { id, status: { in: [...from] } },
    data: { ...patchData(patch), status: to, updatedAt: now },
  });
  if (count === 0) return false;
  await tx.emailEvent.create({
    data: { messageId: id, type: event.type, ...detailOf(event.detail), createdAt: now },
  });
  return true;
}

async function upsertSuppression(
  tx: Tx,
  { email, scope, reason, sourceMessageId, detail }: NewSuppression,
) {
  const existing = await tx.suppression.findUnique({
    where: { email_scope: { email, scope } },
    select: { reason: true },
  });
  if (!replacesSuppression(existing?.reason, reason)) return;
  const data = { reason, sourceMessageId: sourceMessageId ?? null, ...detailOf(detail) };
  await tx.suppression.upsert({
    where: { email_scope: { email, scope } },
    create: { email, scope, ...data },
    update: data,
  });
}

const deliverySelect = {
  id: true,
  status: true,
  messageIdHdr: true,
  toEmail: true,
  toName: true,
  fromEmail: true,
  fromName: true,
  replyTo: true,
  subject: true,
  category: true,
  templateKey: true,
  htmlBody: true,
  textBody: true,
  icsMethod: true,
  icsBody: true,
  unsubscribeToken: true,
  attempts: true,
  firstAttemptAt: true,
  bookingId: true,
  providerGroup: true,
  booking: { select: { status: true, startUtc: true } },
} as const;

export function createPrismaEmailStore(prisma: PrismaClient): EmailStore {
  return {
    async insertMessage({ links = [], trackingEnabled = false, ...message }, event) {
      try {
        // Phase 10 M8: tracked links go in with the message (one insert, one transaction).
        const created = await prisma.emailMessage.create({
          data: {
            ...message,
            trackingEnabled,
            nextAttemptAt: toDate(message.nextAttemptAt),
            events: { create: { type: event.type, ...detailOf(event.detail) } },
            ...(links.length === 0
              ? {}
              : { links: { create: links.map((link) => ({ ...link })) } }),
          },
          select: { id: true, status: true },
        });
        return created;
      } catch (error) {
        if (message.dedupeKey !== null && isDedupeClash(error)) {
          throw new DedupeConflictError(message.dedupeKey, { cause: error });
        }
        throw error;
      }
    },

    findByDedupeKey(dedupeKey) {
      return prisma.emailMessage.findUnique({
        where: { dedupeKey },
        select: { id: true, status: true },
      });
    },

    transition(request) {
      return prisma.$transaction((tx) => casTransition(tx, request));
    },

    async appendEvent(messageId, event, at) {
      await prisma.emailEvent.create({
        data: {
          messageId,
          type: event.type,
          ...detailOf(event.detail),
          createdAt: toDbInstant(at),
        },
      });
    },

    findSuppressions(email) {
      return prisma.suppression.findMany({
        where: { email },
        select: { email: true, scope: true, reason: true },
      });
    },

    async saveSuppression({ email, scope, reason, sourceMessageId, detail }) {
      const data = { reason, sourceMessageId: sourceMessageId ?? null, ...detailOf(detail) };
      await prisma.suppression.upsert({
        where: { email_scope: { email, scope } },
        create: { email, scope, ...data },
        update: data,
      });
    },

    async loadForDelivery(id): Promise<DeliverableMessage | null> {
      const row = await prisma.emailMessage.findUnique({ where: { id }, select: deliverySelect });
      if (row === null) return null;
      const { booking, firstAttemptAt, htmlBody, textBody, ...rest } = row;
      return {
        ...rest,
        htmlBody: htmlBody ?? '',
        textBody: textBody ?? '',
        firstAttemptAt: firstAttemptAt === null ? null : firstAttemptAt.getTime(),
        bookingStatus: booking?.status ?? null,
        bookingStartAt: booking === null ? null : booking.startUtc.getTime(),
      };
    },

    async saveRawHeaders(id, headers) {
      await prisma.emailMessage.update({ where: { id }, data: { rawHeaders: headers } });
    },

    async postpone(id, nextAttemptAt, event, at) {
      const now = toDbInstant(at);
      await prisma.$transaction([
        prisma.emailMessage.update({
          where: { id },
          data: { nextAttemptAt: toDbInstant(nextAttemptAt), updatedAt: now },
        }),
        prisma.emailEvent.create({
          data: { messageId: id, type: event.type, ...detailOf(event.detail), createdAt: now },
        }),
      ]);
    },

    applyDeliveryProblem({ suppression, emailIssue, ...request }) {
      return prisma.$transaction(async (tx) => {
        if (!(await casTransition(tx, request))) return false;
        if (suppression !== undefined) await upsertSuppression(tx, suppression);
        if (emailIssue !== undefined) {
          const message = await tx.emailMessage.findUniqueOrThrow({
            where: { id: request.id },
            select: { bookingId: true, toEmail: true },
          });
          if (message.bookingId !== null) {
            // Only an attendee's problem flags the booking (the owner's own inbox does not).
            await tx.booking.updateMany({
              where: { id: message.bookingId, attendees: { some: { email: message.toEmail } } },
              data: { emailIssue, emailIssueAt: toDbInstant(request.at) },
            });
          }
        }
        return true;
      });
    },

    async cancelPending(bookingId, templateKeys, at) {
      const pending = await prisma.emailMessage.findMany({
        where: {
          bookingId,
          templateKey: { in: [...templateKeys] },
          status: { in: ['QUEUED', 'DEFERRED'] },
        },
        select: { id: true },
      });
      let cancelled = 0;
      for (const { id } of pending) {
        const moved = await prisma.$transaction((tx) =>
          casTransition(tx, {
            id,
            from: ['QUEUED', 'DEFERRED'],
            to: 'CANCELLED',
            at,
            event: { type: 'CANCELLED', detail: { reason: 'booking-changed' } },
          }),
        );
        if (moved) cancelled += 1;
      }
      return cancelled;
    },

    countSoftBounces(email, since) {
      return prisma.emailEvent.count({
        where: {
          type: { in: ['BOUNCED_SYNC', 'BOUNCED_ASYNC'] },
          createdAt: { gte: toDbInstant(since) },
          detail: { path: ['bounce'], equals: 'soft' },
          message: { toEmail: email },
        },
      });
    },

    findByMessageIdHeader(messageIdHdr) {
      return prisma.emailMessage.findUnique({
        where: { messageIdHdr },
        select: { id: true, status: true },
      });
    },

    async deleteSuppression(email, scope) {
      const { count } = await prisma.suppression.deleteMany({ where: { email, scope } });
      return count > 0;
    },

    findDue(dueBefore, limit): Promise<SweepCandidate[]> {
      // Served by the partial index email_messages_due (raw migration).
      return prisma.emailMessage.findMany({
        where: { status: { in: [...SWEEPABLE] }, nextAttemptAt: { lte: toDbInstant(dueBefore) } },
        orderBy: { nextAttemptAt: 'asc' },
        take: limit,
        select: candidateSelect,
      });
    },

    findStuckSending(updatedBefore, limit): Promise<SweepCandidate[]> {
      return prisma.emailMessage.findMany({
        where: { status: 'SENDING', updatedAt: { lt: toDbInstant(updatedBefore) } },
        orderBy: { updatedAt: 'asc' },
        take: limit,
        select: candidateSelect,
      });
    },
  };
}
