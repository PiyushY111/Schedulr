import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import type { TemplateData, TemplateKey } from '@scheduler/email-templates';

import { CATEGORY_PRIORITY } from './categories';
import type { Customization, TemplateCustomizer } from './customization/customizer';
import { CategoryMismatchError, DedupeConflictError, InvalidRecipientError } from './errors';
import type {
  Clock,
  EmailQueue,
  EmailStore,
  EngineLogger,
  MessageRef,
  NewEvent,
  NewMessage,
  TemplateRenderer,
} from './ports';
import { providerGroupOf } from './stats/provider-group';
import { isSuppressed } from './suppression';
import type { RewriteResult } from './tracking/rewrite';
import type { EmailTracker, TrackInput } from './tracking/tracker';
import type { EmailCategory, EmailStatus } from './types';

export interface SendEmailInput<K extends TemplateKey> {
  template: K;
  to: { email: string; name?: string | undefined };
  /** Typed from the registry and validated with its schema. */
  data: TemplateData<K>;
  /** Must equal the registry's category for `template` (asserted). */
  category: EmailCategory;
  bookingId?: string | undefined;
  /** Idempotency: the same key returns the same message and never sends twice. */
  dedupeKey?: string | undefined;
  /** Optional delayed send (reminders use their own job). */
  sendAt?: Date | undefined;
  /** Phase 15. */
  locale?: string | undefined;
  /** From display name (`Asha Rao via Scheduler`); default: the configured sender name. */
  fromName?: string | undefined;
  replyTo?: string | undefined;
  /** Booking invites: the .ics (Phase 6 builder); its METHOD must equal `method`. */
  calendar?: { method: 'REQUEST' | 'CANCEL'; ics: string } | undefined;
  /** REMINDER only: adds List-Unsubscribe / List-Unsubscribe-Post (createUnsubscribeToken). */
  unsubscribeToken?: string | undefined;
  /** Phase 10 M6: the message this one resends (message log "Resend"). */
  resentFromId?: string | undefined;
}

export interface SendEmailResult {
  messageId: string;
  status: EmailStatus;
  deduped: boolean;
}

export interface SendEmailDeps {
  store: EmailStore;
  queue: EmailQueue;
  renderer: TemplateRenderer;
  clock: Clock;
  logger: EngineLogger;
  sender: { fromEmail: string; fromName: string; domain: string };
  /** Phase 10 M2: the owner's wording for booking emails; without it, always the built-in. */
  customizer?: Pick<TemplateCustomizer, 'customize'> | undefined;
  /** Phase 10 M8: optional open/click tracking; without it, mail is never tracked. */
  tracker?: EmailTracker | undefined;
}

export type SendEmail = <K extends TemplateKey>(
  input: SendEmailInput<K>,
) => Promise<SendEmailResult>;

const recipientSchema = z.email();

const deduped = ({ id, status }: MessageRef): SendEmailResult => ({
  messageId: id,
  status,
  deduped: true,
});

/**
 * The one way to send an email: validates, dedupes, checks suppression, renders, stores the
 * message with a QUEUED (or SUPPRESSED) event in one transaction, then enqueues delivery.
 *
 * Transactional outbox: the row is the source of truth. If enqueueing fails the caller still gets
 * its result and the message stays QUEUED; the outbox sweeper enqueues it within a minute or two.
 */
export function createSendEmail(deps: SendEmailDeps): SendEmail {
  const { store, queue, renderer, clock, logger, sender, customizer, tracker } = deps;

  async function insertOnce(
    message: NewMessage,
    event: NewEvent,
  ): Promise<SendEmailResult | MessageRef> {
    try {
      return await store.insertMessage(message, event);
    } catch (error) {
      // Lost a race with a concurrent call carrying the same key: that message is ours too.
      if (!(error instanceof DedupeConflictError)) throw error;
      const winner = await store.findByDedupeKey(error.dedupeKey);
      if (winner === null) throw error;
      return deduped(winner);
    }
  }

  /** Never drops the email: the default was rendered; the timeline says why (Phase 10 M2). */
  async function recordFallback(
    messageId: string,
    { templateId, error }: Extract<Customization, { kind: 'fallback' }>,
    at: number,
  ) {
    logger.error(
      { messageId, templateId, error },
      'Custom email template failed to render; sent the built-in template instead',
    );
    await store.appendEvent(
      messageId,
      { type: 'TEMPLATE_FALLBACK', detail: { templateId, error } },
      at,
    );
  }

  /** A failed lookup never holds mail back: it goes out untracked (Phase 10 M8). */
  async function track(input: TrackInput): Promise<RewriteResult | null> {
    if (tracker === undefined) return null;
    try {
      return await tracker.apply(input);
    } catch (error) {
      logger.error(
        { err: error, messageId: input.messageId },
        'Could not decide email tracking; sending this message untracked',
      );
      return null;
    }
  }

  return async function sendEmail(input) {
    renderer.parse(input.template, input.data);
    const expected = renderer.categoryOf(input.template);
    if (expected !== null && expected !== input.category) {
      throw new CategoryMismatchError(input.template, expected, input.category);
    }
    if (!recipientSchema.safeParse(input.to.email).success) throw new InvalidRecipientError();
    if (input.unsubscribeToken !== undefined && input.category !== 'REMINDER') {
      throw new TypeError('Only REMINDER mail carries an unsubscribe token');
    }

    if (input.dedupeKey !== undefined) {
      const existing = await store.findByDedupeKey(input.dedupeKey);
      if (existing !== null) return deduped(existing);
    }

    const suppressed = await isSuppressed(store, input.to.email, input.category);
    const custom: Customization = (await customizer?.customize({
      template: input.template,
      data: input.data,
      to: input.to.email,
      bookingId: input.bookingId,
    })) ?? { kind: 'default' };
    const rendered =
      custom.kind === 'custom'
        ? custom.rendered
        : await renderer.render(input.template, input.data);
    const now = clock.now();
    const status = suppressed ? 'SUPPRESSED' : 'QUEUED';
    const sendAt = input.sendAt?.getTime() ?? now;
    const id = randomUUID();
    const tracked = suppressed
      ? null
      : await track({
          messageId: id,
          category: input.category,
          bookingId: input.bookingId,
          to: input.to.email,
          html: rendered.html,
        });
    const stored = await insertOnce(
      {
        id,
        messageIdHdr: `<${id}@${sender.domain}>`,
        toEmail: input.to.email,
        toName: input.to.name ?? null,
        fromEmail: sender.fromEmail,
        fromName: input.fromName ?? null,
        replyTo: input.replyTo ?? null,
        subject: rendered.subject,
        category: input.category,
        templateKey: input.template,
        dedupeKey: input.dedupeKey ?? null,
        status,
        nextAttemptAt: suppressed ? null : sendAt,
        htmlBody: tracked?.html ?? rendered.html,
        textBody: rendered.text,
        icsMethod: input.calendar?.method ?? null,
        icsBody: input.calendar?.ics ?? null,
        unsubscribeToken: input.unsubscribeToken ?? null,
        bookingId: input.bookingId ?? null,
        resentFromId: input.resentFromId ?? null,
        providerGroup: providerGroupOf(input.to.email),
        trackingEnabled: tracked !== null,
        links: tracked?.links ?? [],
      },
      firstEventOf(status, custom),
    );
    if ('deduped' in stored) return stored;
    if (custom.kind === 'fallback') await recordFallback(stored.id, custom, now);

    if (stored.status === 'QUEUED') {
      try {
        await queue.enqueueDeliver(stored.id, {
          priority: CATEGORY_PRIORITY[input.category],
          delayMs: Math.max(0, sendAt - now),
        });
      } catch (error) {
        logger.error(
          { err: error, messageId: stored.id },
          'Could not enqueue email delivery; the outbox sweeper will retry',
        );
      }
    }
    return { messageId: stored.id, status: stored.status, deduped: false };
  };
}

/** The first timeline entry; a custom send names the template version it used. */
const firstEventOf = (status: NewMessage['status'], custom: Customization): NewEvent =>
  custom.kind === 'custom'
    ? { type: status, detail: { template: custom.source } }
    : { type: status };
