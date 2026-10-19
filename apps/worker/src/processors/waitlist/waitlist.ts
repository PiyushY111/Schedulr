import { createHash, randomBytes } from 'node:crypto';

import type { SendEmail } from '@scheduler/email-engine';
import { MINUTE_MS, toIsoUtc } from '@scheduler/scheduling';
import { WAITLIST_OFFER_MINUTES } from '@scheduler/shared';
import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../../lib/clock';

import type { WaitlistEmailEntry, WaitlistJobsRepository } from './waitlist.repository';

export interface WaitlistJobsDeps {
  repository: WaitlistJobsRepository;
  sendEmail: SendEmail;
  cipher: Pick<TokenCipher, 'decrypt'>;
  /** The owner's cached slots change (a hold appears or goes). */
  invalidate: (ownerId: string) => Promise<unknown>;
  /** The offer's `waitlist-expire` job at `expiresAt`. */
  scheduleExpiry: (entryId: string, expiresAt: number) => Promise<unknown>;
  clock: Clock;
  webUrl: string;
  logger: { info(obj: object, msg: string): void; warn(obj: object, msg: string): void };
}

const OFFER_MS = WAITLIST_OFFER_MINUTES * MINUTE_MS;
/** Seats of one group time freed at once are offered in one job, up to this many. */
const MAX_OFFERS_PER_JOB = 10;
const SWEEP_BATCH = 100;
/** 256-bit link tokens, like every other emailed token (same sha256 as the API's). */
const TOKEN_BYTES = 32;

const newToken = () => {
  const raw = randomBytes(TOKEN_BYTES).toString('base64url');
  return { raw, hash: createHash('sha256').update(raw).digest('hex') };
};

const sender = (entry: WaitlistEmailEntry) => ({
  to: { email: entry.email, name: entry.name },
  category: 'TRANSACTIONAL' as const,
  fromName: `${entry.hostName} via Schedulr`,
});

const fields = (entry: WaitlistEmailEntry) => ({
  name: entry.name,
  eventTitle: entry.title,
  hostName: entry.hostName,
  recipientTimeZone: entry.timeZone,
});

const endOf = (start: number, entry: WaitlistEmailEntry) => start + entry.durationMin * MINUTE_MS;

/**
 * Phase 13 M6 maintenance jobs. `offer`: a freed time goes to the next one waiting (one live offer
 * per seat, so the line keeps its order) with a 30-minute claim link; `expire` ends a window that
 * passed and offers the time on; `sweep` catches windows whose job Redis lost.
 */
export function createWaitlistJobs(deps: WaitlistJobsDeps) {
  const { repository, clock } = deps;

  async function offer(payload: { eventTypeId: string; slotStartUtc: number; entryId?: string }) {
    let offered = 0;
    // A group time may have several seats free: each goes to the next person, one by one.
    while (offered < MAX_OFFERS_PER_JOB) {
      const now = clock.now();
      const token = newToken();
      const expiresAt = now + OFFER_MS;
      const entry = await repository.offerNext({
        eventTypeId: payload.eventTypeId,
        slotStart: payload.slotStartUtc,
        entryId: payload.entryId,
        now,
        expiresAt,
        claimTokenHash: token.hash,
      });
      if (entry === null) break;
      offered += 1;
      await deps.invalidate(entry.ownerId);
      await deps.scheduleExpiry(entry.id, expiresAt);
      await deps.sendEmail({
        ...sender(entry),
        template: 'waitlist.offer',
        dedupeKey: `waitlist-offer:${entry.id}:${token.hash.slice(0, 16)}`,
        data: {
          ...fields(entry),
          startUtc: toIsoUtc(payload.slotStartUtc),
          endUtc: toIsoUtc(endOf(payload.slotStartUtc, entry)),
          expiresAt: toIsoUtc(expiresAt),
          claimUrl: `${deps.webUrl}/w/${token.raw}`,
        },
      });
      deps.logger.info(
        { event: 'waitlist.offered', entryId: entry.id, eventTypeId: entry.eventTypeId },
        'Waitlist offer sent',
      );
      if (payload.entryId !== undefined) break;
    }
    return { offered };
  }

  async function expire({ entryId }: { entryId: string }) {
    const entry = await repository.expire(entryId, clock.now());
    if (entry === null) return { expired: false };
    await deps.invalidate(entry.ownerId);
    const slot = entry.offeredSlot;
    if (slot !== null) {
      await deps.sendEmail({
        ...sender(entry),
        template: 'waitlist.expired',
        dedupeKey: `waitlist-expired:${entry.id}`,
        data: {
          ...fields(entry),
          startUtc: toIsoUtc(slot),
          endUtc: toIsoUtc(endOf(slot, entry)),
          rebookUrl: `${deps.webUrl}/${entry.username}/${entry.eventSlug}`,
        },
      });
      await offer({ eventTypeId: entry.eventTypeId, slotStartUtc: slot });
    }
    return { expired: true };
  }

  return {
    offer,
    expire,

    /** Every 5 minutes: windows that passed while their job was lost (a Redis flush). */
    async sweep() {
      const ids = await repository.overdue(clock.now(), SWEEP_BATCH);
      for (const entryId of ids) await expire({ entryId });
      if (ids.length > 0)
        deps.logger.warn({ count: ids.length }, 'Expired waitlist offers the sweep found');
      return { expired: ids.length };
    },

    /** "You are on the waitlist", with the leave link (the token travels encrypted). */
    async joined({ entryId, leave }: { entryId: string; leave: string }) {
      const entry = await repository.find(entryId);
      if (entry === null) return { sent: false };
      const token = deps.cipher.decrypt(leave, `waitlist:${entryId}:leave`);
      const target =
        entry.slotStart === null
          ? { type: 'DAY' as const, date: entry.dayLocal ?? '' }
          : {
              type: 'SLOT' as const,
              startUtc: toIsoUtc(entry.slotStart),
              endUtc: toIsoUtc(endOf(entry.slotStart, entry)),
            };
      await deps.sendEmail({
        ...sender(entry),
        template: 'waitlist.joined',
        dedupeKey: `waitlist-joined:${entry.id}`,
        data: {
          ...fields(entry),
          target,
          position: entry.position,
          leaveUrl: `${deps.webUrl}/waitlist/leave/${token}`,
        },
      });
      return { sent: true };
    },
  };
}

export type WaitlistJobs = ReturnType<typeof createWaitlistJobs>;
