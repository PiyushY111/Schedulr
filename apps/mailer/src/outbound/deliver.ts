import type { Logger } from 'pino';

import {
  admitWarmup,
  buildMime,
  headerBlockOf,
  isStaleReminder,
  providerGroupOf,
  encodeVerp,
  isSuppressed,
  MimeBuildError,
  recordBounce,
  recordFailure,
  recordSuppressed,
  transition,
} from '@scheduler/email-engine';
import type {
  Clock,
  DeliverableMessage,
  MimeContext,
  EmailStatus,
  EmailStore,
  EventDetail,
} from '@scheduler/email-engine';
import { toIsoUtc } from '@scheduler/scheduling';

import type { DkimKeyCache } from '../dkim/key-cache';
import { DkimSignError, signMessage } from '../dkim/sign';
import type { SendingDomain } from '../repository';
import type { DomainThrottle } from '../throttle/domain-throttle';
import { throttleGroup } from '../throttle/groups';
import { warmupCapFor } from '../throttle/warmup';
import type { WarmupCounter } from '../throttle/warmup-counter';

import { classifyAttempt } from './classify';
import type { Outcome } from './classify';
import { nextRetry } from './retry-schedule';
import type { SendLock } from './send-lock';
import type { DeliveryResult, Transport } from './transport';

export interface DeliverConfig {
  /** Warm-up caps apply to `direct` only: a relay or an API provider manages its own reputation. */
  mode: 'direct' | 'relay' | 'brevo' | 'resend';
  /** EMAIL_DEFAULT_DOMAIN: used when the From domain has no EmailDomain row (dev). */
  defaultDomain: string;
  defaultFromName: string;
  /** API_PUBLIC_URL, for List-Unsubscribe. */
  apiUrl: string;
  verpSecret: string;
  warmupEnabled: boolean;
}

export interface DeliverDeps {
  store: EmailStore;
  clock: Clock;
  random?: () => number;
  lock: SendLock;
  throttle: DomainThrottle;
  warmup: WarmupCounter;
  domains: { findDomain(domain: string): Promise<SendingDomain | null> };
  keys: DkimKeyCache;
  transport: Transport;
  logger: Logger;
  config: DeliverConfig;
}

export type DeliverResult =
  | { status: 'skipped'; reason: 'missing' | 'not-due' | 'locked' | 'lost-race' }
  | { status: Extract<EmailStatus, 'SENT' | 'BOUNCED' | 'FAILED' | 'SUPPRESSED' | 'CANCELLED'> }
  | { status: 'DEFERRED'; retryAt: number }
  /** Throttle or warm-up: tried again later; not an attempt. */
  | { status: 'POSTPONED'; until: number };

const DELIVERABLE: readonly EmailStatus[] = ['QUEUED', 'DEFERRED'];
/** Mail about a booking state that no longer holds (stale once the booking is cancelled or replaced). */
const STALE_WHEN_BOOKING_GONE = new Set([
  'booking.confirmed.invitee',
  'booking.confirmed.owner',
  'booking.rescheduled',
  'booking.reminder',
]);
const MAX_RESPONSE = 1000;
const THROTTLE_MIN_MS = 5_000;
const THROTTLE_MAX_MS = 60_000;

const domainOf = (address: string) => address.slice(address.lastIndexOf('@') + 1).toLowerCase();
const truncate = (text: string) => text.slice(0, MAX_RESPONSE);
const clampThrottle = (ms: number) => Math.min(THROTTLE_MAX_MS, Math.max(THROTTLE_MIN_MS, ms));

function attemptDetail(result: DeliveryResult, outcome?: Outcome): EventDetail {
  if (result.kind !== 'attempt') return { reason: result.kind };
  const reply = result.result;
  return {
    ...(reply.type === 'reply' ? { smtpCode: reply.code } : { failure: reply.type }),
    response: truncate(reply.response),
    mxHost: result.mxHost,
    ...(outcome?.kind === 'bounced' ? { enhancedStatus: outcome.enhanced } : {}),
    ...(result.tls === null
      ? { tls: false }
      : {
          tls: true,
          tlsVersion: result.tls.version,
          tlsCipher: result.tls.cipher,
          tlsAuthorized: result.tls.authorized,
        }),
  };
}

/**
 * Delivers one stored message (Phase 7 M4 flow): re-check suppression and booking state, warm-up
 * and throttle, take the send lock, SENDING, build + DKIM-sign, deliver, record the outcome.
 */
export function createDeliver(deps: DeliverDeps) {
  const { store, clock, config, logger } = deps;
  const stateDeps = { store, clock };

  async function precheck(message: DeliverableMessage): Promise<DeliverResult | null> {
    const from = [message.status];
    if (await isSuppressed(store, message.toEmail, message.category)) {
      await recordSuppressed(stateDeps, {
        messageId: message.id,
        from,
        detail: { at: 'delivery' },
      });
      return { status: 'SUPPRESSED' };
    }
    // Phase 10 M10: a reminder after the meeting started is skipped, never sent late.
    if (
      isStaleReminder({
        templateKey: message.templateKey,
        bookingStartAt: message.bookingStartAt ?? null,
        now: clock.now(),
      })
    ) {
      await transition(stateDeps, message.id, from, 'CANCELLED', {
        detail: { reason: 'reminder-stale' },
      });
      return { status: 'CANCELLED' };
    }
    const bookingGone =
      message.bookingStatus === 'CANCELLED' || message.bookingStatus === 'RESCHEDULED';
    if (bookingGone && STALE_WHEN_BOOKING_GONE.has(message.templateKey)) {
      await transition(stateDeps, message.id, from, 'CANCELLED', {
        detail: { reason: `booking-${String(message.bookingStatus).toLowerCase()}` },
      });
      return { status: 'CANCELLED' };
    }
    return null;
  }

  async function postpone(
    message: DeliverableMessage,
    until: number,
    reason: string,
  ): Promise<DeliverResult> {
    await store.postpone(message.id, until, { type: 'THROTTLED', detail: { reason } }, clock.now());
    return { status: 'POSTPONED', until };
  }

  async function capacity(
    message: DeliverableMessage,
    domain: SendingDomain | null,
  ): Promise<DeliverResult | null> {
    const now = clock.now();
    if (config.mode === 'direct' && config.warmupEnabled && domain !== null) {
      // Phase 10 M10: caps per provider group; 20 % of each cap stays for booking mail, and
      // account mail, alerts and test sends are never held back (admitWarmup).
      const cap = warmupCapFor(domain, now);
      if (cap !== null) {
        const group = message.providerGroup ?? providerGroupOf(message.toEmail);
        const sentToday = await deps.warmup.take(domain.domain, group, now);
        const decision = admitWarmup({ category: message.category, cap, sentToday, now });
        if (!decision.admit) {
          await deps.warmup.giveBack(domain.domain, group, now);
          logger.warn(
            { messageId: message.id, cap, group, reason: decision.reason },
            'Warm-up cap reached; deferring to the next UTC day',
          );
          return postpone(message, decision.until, decision.reason);
        }
      }
    }
    const wait = await deps.throttle.take(throttleGroup(domainOf(message.toEmail)));
    return wait > 0 ? postpone(message, now + clampThrottle(wait), 'throttle') : null;
  }

  const mimeContext = (): MimeContext => ({
    date: clock.now(),
    defaultFromName: config.defaultFromName,
    apiUrl: config.apiUrl,
  });

  async function signedMessage(
    message: DeliverableMessage,
    fromDomain: string,
    context: MimeContext,
  ): Promise<Buffer> {
    const raw = await buildMime(message, context);
    // eslint-disable-next-line no-restricted-syntax -- DKIM t= tag needs a Date
    return signMessage(raw, await deps.keys.keysFor(fromDomain), new Date(context.date));
  }

  /** Phase 10 M6: the message log shows the headers as sent; a failure here never stops delivery. */
  async function keepHeaders(messageId: string, raw: Buffer): Promise<void> {
    try {
      await store.saveRawHeaders(messageId, headerBlockOf(raw));
    } catch (error) {
      logger.warn({ err: error, messageId }, 'Could not store the raw headers');
    }
  }

  async function settle(
    message: DeliverableMessage,
    attempts: number,
    firstAttemptAt: number,
    result: DeliveryResult,
  ): Promise<DeliverResult> {
    const target = { messageId: message.id, toEmail: message.toEmail, from: ['SENDING'] as const };
    if (result.kind === 'null-mx') {
      await recordFailure(stateDeps, { ...target, detail: { reason: 'null_mx' } });
      return { status: 'FAILED' };
    }
    if (result.kind === 'nxdomain') {
      await recordBounce(stateDeps, {
        ...target,
        bounce: 'hard',
        detail: { reason: 'nxdomain', enhancedStatus: '5.1.2' },
      });
      return { status: 'BOUNCED' };
    }
    const outcome = classifyAttempt(result.result);
    const detail = attemptDetail(result, outcome);
    const now = clock.now();
    switch (outcome.kind) {
      case 'sent':
        await transition(stateDeps, message.id, ['SENDING'], 'SENT', {
          detail,
          patch: {
            sentAt: now,
            nextAttemptAt: null,
            mxHost: result.mxHost,
            providerGroup: providerGroupOf(message.toEmail, result.mxHost),
            lastResponse: truncate(outcome.response),
          },
        });
        return { status: 'SENT' };
      case 'bounced':
        if (outcome.bounce === 'policy') {
          logger.warn(
            { messageId: message.id, response: outcome.response, alert: 'policy-bounce' },
            'Policy bounce: check sender reputation',
          );
        }
        await recordBounce(stateDeps, {
          ...target,
          bounce: outcome.bounce,
          detail: { ...detail, ...(outcome.bounce === 'policy' ? { alert: 'policy' } : {}) },
        });
        return { status: 'BOUNCED' };
      case 'deferred': {
        const decision = nextRetry({
          failures: attempts,
          firstAttemptAt,
          now,
          category: message.category,
          ...(deps.random ? { random: deps.random } : {}),
        });
        if ('expired' in decision) {
          await recordFailure(stateDeps, { ...target, detail: { ...detail, reason: 'expired' } });
          return { status: 'FAILED' };
        }
        await transition(stateDeps, message.id, ['SENDING'], 'DEFERRED', {
          // Phase 10 M6: the message log shows when the next attempt is due.
          detail: { ...detail, nextAttemptAt: toIsoUtc(decision.retryAt) },
          patch: {
            nextAttemptAt: decision.retryAt,
            mxHost: result.mxHost,
            providerGroup: providerGroupOf(message.toEmail, result.mxHost),
            lastResponse: truncate(outcome.response),
          },
        });
        return { status: 'DEFERRED', retryAt: decision.retryAt };
      }
      case 'failed':
        await recordFailure(stateDeps, { ...target, detail });
        return { status: 'FAILED' };
    }
  }

  return async function deliver(messageId: string): Promise<DeliverResult> {
    const message = await store.loadForDelivery(messageId);
    if (message === null) return { status: 'skipped', reason: 'missing' };
    if (!DELIVERABLE.includes(message.status)) return { status: 'skipped', reason: 'not-due' };

    const early = await precheck(message);
    if (early !== null) return early;
    const fromDomain = domainOf(message.fromEmail);
    const domain = await deps.domains.findDomain(fromDomain);
    const limited = await capacity(message, domain);
    if (limited !== null) return limited;

    const held = await deps.lock.acquire(message.id);
    if (held === null) return { status: 'skipped', reason: 'locked' };
    try {
      const now = clock.now();
      const attempts = message.attempts + 1;
      const firstAttemptAt = message.firstAttemptAt ?? now;
      const sending = await transition(stateDeps, message.id, [message.status], 'SENDING', {
        detail: { attempt: attempts },
        patch: { attempts, firstAttemptAt, nextAttemptAt: null },
      });
      if (!sending) return { status: 'skipped', reason: 'lost-race' };

      let raw: Buffer;
      const context = mimeContext();
      try {
        raw = await signedMessage(message, fromDomain, context);
      } catch (error) {
        if (!(error instanceof MimeBuildError) && !(error instanceof DkimSignError)) throw error;
        logger.error({ err: error, messageId: message.id }, 'Message could not be built or signed');
        await recordFailure(stateDeps, {
          messageId: message.id,
          from: ['SENDING'],
          detail: { reason: 'local', error: error.message },
        });
        return { status: 'FAILED' };
      }
      await keepHeaders(message.id, raw);
      const returnPath = domain?.returnPathDomain ?? `bounce.${config.defaultDomain}`;
      const result = await deps.transport.deliver({
        envelopeFrom: encodeVerp(message.id, returnPath, config.verpSecret),
        recipient: message.toEmail,
        raw,
        message: { source: message, context },
      });
      return await settle(message, attempts, firstAttemptAt, result);
    } finally {
      await held.release();
    }
  };
}

export type Deliver = ReturnType<typeof createDeliver>;
