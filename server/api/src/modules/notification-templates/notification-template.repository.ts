import type { NotificationAudience, NotificationTrigger, Prisma } from '@scheduler/db';
import type { TemplateSlot } from '@scheduler/shared';

import type { Database } from '../../lib/db';
import { translateDbError } from '../../lib/db-errors';
import { ConflictError } from '../../lib/errors';
import type { Logger } from '../../lib/logger';

export interface TemplateRow {
  id: string;
  trigger: NotificationTrigger;
  audience: NotificationAudience;
  eventTypeId: string | null;
  subject: string;
  body: string;
  updatedAt: Date;
}

export interface TemplateContent {
  subject: string;
  body: string;
}

const ROW_FIELDS = {
  id: true,
  trigger: true,
  audience: true,
  eventTypeId: true,
  subject: true,
  body: true,
  updatedAt: true,
} as const satisfies Prisma.NotificationTemplateSelect;

/** Enough history for the overview's "last fallback" warning. */
const FALLBACK_SCAN_LIMIT = 200;

const previewSelect = {
  uid: true,
  title: true,
  startUtc: true,
  endUtc: true,
  inviteeTimeZone: true,
  location: true,
  meetingUrl: true,
  cancelReason: true,
  host: { select: { name: true, timeZone: true, timeFormat: true, username: true } },
  eventType: { select: { slug: true } },
  attendees: { select: { name: true, email: true, isGuest: true }, orderBy: { isGuest: 'asc' } },
  answers: { select: { labelSnapshot: true, value: true } },
  rescheduledFrom: { select: { startUtc: true, endUtc: true } },
} as const satisfies Prisma.BookingSelect;

export type PreviewBookingRow = Prisma.BookingGetPayload<{ select: typeof previewSelect }>;

/** Phase 10 M2: the owner's email wording (Prisma lives only here in this module). */
export function createNotificationTemplateRepository(prisma: Database, logger?: Logger) {
  const where = (
    ownerId: string,
    { trigger, audience }: TemplateSlot,
    eventTypeId: string | null,
  ) => ({
    ownerId,
    trigger,
    audience,
    eventTypeId,
  });

  /** Update in place, else insert. Partial unique indexes decide races (see `save`). */
  const write = (
    ownerId: string,
    slot: TemplateSlot,
    eventTypeId: string | null,
    content: TemplateContent,
  ) =>
    prisma.$transaction(async (tx) => {
      const existing = await tx.notificationTemplate.findFirst({
        where: where(ownerId, slot, eventTypeId),
        select: { id: true },
      });
      return existing === null
        ? tx.notificationTemplate.create({
            data: { ...where(ownerId, slot, eventTypeId), ...content },
            select: ROW_FIELDS,
          })
        : tx.notificationTemplate.update({
            where: { id: existing.id },
            data: content,
            select: ROW_FIELDS,
          });
    });

  return {
    /** Every override of the owner (at most 10 per event type plus 10 global). */
    listForOwner: (ownerId: string): Promise<TemplateRow[]> =>
      prisma.notificationTemplate.findMany({
        where: { ownerId },
        select: ROW_FIELDS,
        orderBy: [{ trigger: 'asc' }, { audience: 'asc' }, { createdAt: 'asc' }],
      }),

    /**
     * Upsert by (owner, trigger, audience, event type or none). Two first saves racing: one
     * insert loses on the partial unique index, and the retry updates the winner's row.
     */
    async save(
      ownerId: string,
      slot: TemplateSlot,
      eventTypeId: string | null,
      content: TemplateContent,
    ): Promise<TemplateRow> {
      try {
        return await write(ownerId, slot, eventTypeId, content);
      } catch (error) {
        const translated = translateDbError(error, logger);
        if (!(translated instanceof ConflictError)) throw translated;
        return write(ownerId, slot, eventTypeId, content);
      }
    },

    /** True when a row was removed. */
    async remove(
      ownerId: string,
      slot: TemplateSlot,
      eventTypeId: string | null,
    ): Promise<boolean> {
      const { count } = await prisma.notificationTemplate.deleteMany({
        where: where(ownerId, slot, eventTypeId),
      });
      return count > 0;
    },

    /** Recent sends where a custom template failed and the default went out instead. */
    async lastFallbacks(ownerId: string, since: Date): Promise<{ templateId: string; at: Date }[]> {
      const events = await prisma.emailEvent.findMany({
        where: {
          type: 'TEMPLATE_FALLBACK',
          createdAt: { gte: since },
          message: { booking: { hostId: ownerId } },
        },
        orderBy: { createdAt: 'desc' },
        take: FALLBACK_SCAN_LIMIT,
        select: { detail: true, createdAt: true },
      });
      return events.flatMap(({ detail, createdAt }) => {
        const templateId =
          typeof detail === 'object' && detail !== null && !Array.isArray(detail)
            ? detail.templateId
            : undefined;
        return typeof templateId === 'string' ? [{ templateId, at: createdAt }] : [];
      });
    },

    /** The labels of an event type's active questions; null when it is not the owner's. */
    async eventQuestionLabels(ownerId: string, eventTypeId: string): Promise<string[] | null> {
      const event = await prisma.eventType.findFirst({
        where: { id: eventTypeId, ownerId, deletedAt: null },
        select: { questions: { where: { active: true }, select: { label: true } } },
      });
      return event === null ? null : event.questions.map((question) => question.label);
    },

    /** One of the owner's bookings, for "preview with this booking". */
    bookingForPreview: (ownerId: string, uid: string): Promise<PreviewBookingRow | null> =>
      prisma.booking.findFirst({ where: { hostId: ownerId, uid }, select: previewSelect }),
  };
}

export type NotificationTemplateRepository = Omit<
  ReturnType<typeof createNotificationTemplateRepository>,
  'bookingForPreview'
>;
export type PreviewBookingRepository = Pick<
  ReturnType<typeof createNotificationTemplateRepository>,
  'bookingForPreview'
>;
