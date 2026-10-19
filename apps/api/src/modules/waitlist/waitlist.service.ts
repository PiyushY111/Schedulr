import {
  fromIsoUtc,
  localDateOf,
  MINUTE_MS,
  parseLocalDate,
  parseZone,
  toIsoUtc,
} from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';
import { ErrorCode, waitlistJoinSchema } from '@scheduler/shared';
import type {
  WaitlistEntryView,
  WaitlistJoined,
  WaitlistLeaveView,
  WaitlistOfferView,
  WaitlistTargetView,
} from '@scheduler/shared';
import type { TokenCipher } from '@scheduler/shared/crypto';

import type { Clock } from '../../lib/clock';
import {
  AppError,
  ConflictError,
  fieldError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import type { Logger } from '../../lib/logger';
import { generateToken, hashToken } from '../../lib/tokens';
import { validationDetails } from '../../middleware/validate';
import type { AvailabilityInvalidator } from '../availability/invalidation';
import type { SlotEventType } from '../availability/repository';
import type { AvailabilityService } from '../availability/service';
import type { BotGuard } from '../bookings/bot-guard';
import { WAITLIST_KINDS } from '../public/service';

import { AlreadyWaitingError } from './waitlist.repository';
import type { WaitlistEntryRecord, WaitlistRepository } from './waitlist.repository';

export interface WaitlistJobs {
  /** "You are on the waitlist" with the encrypted leave token. */
  joined: (entryId: string, leave: string) => Promise<void>;
  /** A held time freed up again (an offer let go): offer it to the next. */
  offer: (offer: { eventTypeId: string; slotStartUtc: EpochMs; entryId?: string }) => Promise<void>;
  /** The offer ended early (claimed, left): its expiry job has nothing to do. */
  cancelExpiry: (entryId: string) => Promise<void>;
}

export interface WaitlistServiceDeps {
  repository: WaitlistRepository;
  availability: Pick<
    AvailabilityService,
    'publicEventType' | 'eventTypeFor' | 'check' | 'eventSlots'
  >;
  botGuard: Pick<BotGuard, 'check'>;
  cipher: Pick<TokenCipher, 'encrypt'>;
  jobs: WaitlistJobs;
  onAvailabilityChange: AvailabilityInvalidator;
  clock: Clock;
  logger: Pick<Logger, 'info' | 'warn'>;
}

/** The leave token's ciphertext is bound to its entry (AAD). */
export const leaveAad = (entryId: string) => `waitlist:${entryId}:leave`;

/** What an "offer now" may look at for a day entry: the owner's list is short. */
const OWNER_LIST_LIMIT = 500;

const notFound = () => new NotFoundError('Not found');
export const offerExpired = () =>
  new AppError(ErrorCode.OFFER_EXPIRED, 410, 'This offer has ended; the time went to someone else');
const waitlistFull = () => new AppError(ErrorCode.WAITLIST_FULL, 409, 'This waitlist is full');
const notWaitable = () =>
  new AppError(ErrorCode.SLOT_UNAVAILABLE, 409, 'This event has no waitlist');

/** `slot:2026-10-05T10:00:00Z` / `day:2026-10-05`: the line positions belong to. */
export const targetKeyOf = (target: { slotStart: EpochMs | null; dayLocal: string | null }) =>
  target.slotStart === null ? `day:${target.dayLocal ?? ''}` : `slot:${toIsoUtc(target.slotStart)}`;

export function targetViewOf(entry: {
  slotStart: EpochMs | null;
  dayLocal: string | null;
  durationMin: number;
}): WaitlistTargetView {
  return entry.slotStart === null
    ? { type: 'DAY', date: entry.dayLocal ?? '' }
    : {
        type: 'SLOT',
        startUtc: toIsoUtc(entry.slotStart),
        endUtc: toIsoUtc(entry.slotStart + entry.durationMin * MINUTE_MS),
      };
}

export const isWaitlistEvent = (eventType: SlotEventType) =>
  eventType.settings.waitlistEnabled && WAITLIST_KINDS.has(eventType.kind);

const iso = (instant: EpochMs | null) => (instant === null ? null : toIsoUtc(instant));

/** An offer as a booking through its claim link sees it (Phase 6 booking path). */
export interface ResolvedOffer {
  entry: WaitlistEntryRecord;
  eventType: SlotEventType;
  /** Offered and inside its window right now. */
  live: boolean;
}

/** Phase 13 M6: joining and leaving a waitlist, the claim page, and the owner's list. */
export function createWaitlistService(deps: WaitlistServiceDeps) {
  const { repository, availability, clock } = deps;

  /** An offer let go (left, removed): its time goes to the next person, its hold is freed. */
  async function letGo(entry: WaitlistEntryRecord) {
    await deps.onAvailabilityChange(entry.ownerId);
    await deps.jobs.cancelExpiry(entry.id);
    if (entry.offeredSlot !== null) {
      await deps.jobs.offer({ eventTypeId: entry.eventTypeId, slotStartUtc: entry.offeredSlot });
    }
  }

  /** A day of the event as the joiner sees it, in their zone: its free and full times. */
  async function dayOf(eventType: SlotEventType, date: string, tz: string, duration: number) {
    const day = parseLocalDate(date);
    const slots = await availability.eventSlots(eventType, {
      from: day,
      to: day,
      tz: parseZone(tz),
      duration,
    });
    const free = slots.days.find((day) => day.date === date)?.slots ?? [];
    const full = slots.full?.find((day) => day.date === date)?.slots ?? [];
    return { free, full };
  }

  function entryView(entry: WaitlistEntryRecord): WaitlistEntryView {
    return {
      id: entry.id,
      target: targetViewOf(entry),
      position: entry.position,
      status: entry.status,
      name: entry.name,
      email: entry.email,
      timeZone: entry.timeZone,
      createdAt: toIsoUtc(entry.createdAt),
      offerExpiresAt: iso(entry.offerExpiresAt),
      offeredSlotUtc: iso(entry.offeredSlot),
    };
  }

  return {
    /**
     * `POST /public/waitlist/:username/:eventSlug`. Only a time (or day) that is full right now
     * can be waited for; the line is per target, capped by the event's setting.
     */
    async join(command: {
      username: string;
      slug: string;
      body: unknown;
      bot: unknown;
      ip: string | undefined;
    }): Promise<WaitlistJoined> {
      const eventType = await availability.publicEventType(command.username, command.slug);
      if (!isWaitlistEvent(eventType)) throw notWaitable();
      const parsed = waitlistJoinSchema.safeParse(command.body);
      if (!parsed.success)
        throw new ValidationError('Invalid request', {
          details: { body: validationDetails(parsed.error) },
        });
      const { target, durationMin, timeZone, name, email } = parsed.data;
      if (!eventType.durations.includes(durationMin))
        throw fieldError(['durationMin'], 'Choose one of the listed durations');
      await deps.botGuard.check({
        bot: command.bot,
        username: command.username,
        slug: command.slug,
        ip: command.ip,
      });
      let slotStart: EpochMs | null = null;
      let dayLocal: string | null = null;
      if (target.type === 'SLOT') {
        slotStart = fromIsoUtc(target.startUtc);
        const day = await dayOf(
          eventType,
          localDateOf(slotStart, parseZone(timeZone)),
          timeZone,
          durationMin,
        );
        if (day.free.some((slot) => fromIsoUtc(slot.start) === slotStart))
          throw new ConflictError('This time is free: book it instead');
        if (!day.full.some((slot) => fromIsoUtc(slot.start) === slotStart))
          throw fieldError(['target'], 'This time cannot be waited for');
      } else {
        dayLocal = target.date;
        const day = await dayOf(eventType, target.date, timeZone, durationMin);
        if (day.free.length > 0) throw new ConflictError('This day still has free times: book one');
        if (day.full.length === 0) throw fieldError(['target'], 'This day cannot be waited for');
      }
      const targetKey = targetKeyOf({ slotStart, dayLocal });
      if (await repository.isWaiting(eventType.id, targetKey, email))
        throw new ConflictError('You are already on this waitlist');
      const leave = generateToken();
      let joined: Awaited<ReturnType<WaitlistRepository['join']>>;
      try {
        joined = await repository.join(
          {
            eventTypeId: eventType.id,
            targetType: target.type,
            slotStart,
            dayLocal,
            targetKey,
            durationMin,
            timeZone,
            email,
            name,
            leaveTokenHash: hashToken(leave),
          },
          eventType.settings.waitlistMaxEntries,
        );
      } catch (error) {
        if (error instanceof AlreadyWaitingError)
          throw new ConflictError('You are already on this waitlist');
        throw error;
      }
      if (joined === 'full') throw waitlistFull();
      await deps.jobs.joined(joined.id, deps.cipher.encrypt(leave, leaveAad(joined.id)));
      deps.logger.info(
        { event: 'waitlist.joined', eventTypeId: eventType.id, entryId: joined.id },
        'Joined a waitlist',
      );
      return {
        position: joined.position,
        ahead: joined.ahead,
        target: targetViewOf({ slotStart, dayLocal, durationMin }),
      };
    },

    /** `GET /public/waitlist/leave/:token` (reading never changes it). */
    async leaveView(token: string): Promise<WaitlistLeaveView> {
      const entry = await repository.findByLeaveHash(hashToken(token));
      if (entry === null) throw notFound();
      return {
        status: entry.status,
        title: entry.title,
        hostName: entry.hostName,
        target: targetViewOf(entry),
        timeZone: entry.timeZone,
      };
    },

    /** `POST /public/waitlist/leave/:token`: idempotent; an offer held is let go to the next. */
    async leave(token: string): Promise<WaitlistLeaveView> {
      const ended = await repository.leaveByToken(hashToken(token), clock.now());
      if (ended === null) throw notFound();
      if (ended.wasOffered) await letGo(ended.entry);
      const { entry } = ended;
      return {
        status: entry.status,
        title: entry.title,
        hostName: entry.hostName,
        target: targetViewOf(entry),
        timeZone: entry.timeZone,
      };
    },

    /** `GET /public/w/:token`: the claim page (the booking form books it). */
    async offerView(token: string): Promise<WaitlistOfferView> {
      const entry = await repository.findByClaimHash(hashToken(token));
      if (entry === null) throw notFound();
      const live =
        entry.status === 'OFFERED' &&
        entry.offerExpiresAt !== null &&
        entry.offerExpiresAt > clock.now();
      return {
        status: live || entry.status !== 'OFFERED' ? entry.status : 'EXPIRED',
        expiresAt: iso(entry.offerExpiresAt),
        slot:
          entry.offeredSlot === null
            ? null
            : {
                startUtc: toIsoUtc(entry.offeredSlot),
                endUtc: toIsoUtc(entry.offeredSlot + entry.durationMin * MINUTE_MS),
              },
        target: targetViewOf(entry),
        name: entry.name,
        email: entry.email,
        timeZone: entry.timeZone,
        durationMin: entry.durationMin,
        username: entry.username,
        eventSlug: entry.eventSlug,
      };
    },

    /**
     * The booking path's view of a claim link: the entry and its event, whatever its state (a
     * retried claim replays its booking first; then a dead offer is 410).
     */
    async resolveForBooking(token: string): Promise<ResolvedOffer> {
      const entry = await repository.findByClaimHash(hashToken(token));
      if (entry === null) throw offerExpired();
      const eventType = await availability.eventTypeFor(entry.ownerId, entry.eventTypeId);
      if (eventType === null) throw offerExpired();
      const live =
        entry.status === 'OFFERED' &&
        entry.offerExpiresAt !== null &&
        entry.offerExpiresAt > clock.now();
      return { entry, eventType, live };
    },

    /** After a claim committed: the expiry job has nothing left to do. */
    claimed: (entryId: string) => deps.jobs.cancelExpiry(entryId),

    /** `GET /event-types/:id/waitlist`. */
    async list(ownerId: string, eventTypeId: string): Promise<WaitlistEntryView[]> {
      if ((await availability.eventTypeFor(ownerId, eventTypeId)) === null) throw notFound();
      const entries = await repository.listOwned(ownerId, eventTypeId, OWNER_LIST_LIMIT);
      return entries.map(entryView);
    },

    /** `DELETE /event-types/:id/waitlist/:entryId`: an offer held is let go to the next. */
    async remove(ownerId: string, eventTypeId: string, entryId: string): Promise<void> {
      const owned = await repository.findOwned(ownerId, entryId);
      if (owned?.eventTypeId !== eventTypeId) throw notFound();
      const ended = await repository.removeOwned(ownerId, entryId, clock.now());
      if (ended?.wasOffered === true) await letGo(ended.entry);
    },

    /**
     * `POST /event-types/:id/waitlist/:entryId/offer`: offer a free time to this person now —
     * their own time when it is free, or for a day the first free time that day.
     */
    async offerNow(ownerId: string, eventTypeId: string, entryId: string): Promise<void> {
      const entry = await repository.findOwned(ownerId, entryId);
      if (entry?.eventTypeId !== eventTypeId) throw notFound();
      if (entry.status !== 'WAITING')
        throw new ConflictError('Only someone still waiting can be offered a time');
      const eventType = await availability.eventTypeFor(ownerId, eventTypeId);
      if (eventType === null) throw notFound();
      let slot: EpochMs | null = null;
      if (entry.slotStart !== null) {
        const outcome = await availability.check(eventType, entry.slotStart, entry.durationMin);
        if (outcome === 'ok') slot = entry.slotStart;
      } else {
        const date = entry.dayLocal ?? '';
        const day = await dayOf(eventType, date, entry.timeZone, entry.durationMin);
        const [first] = day.free;
        if (first !== undefined) slot = fromIsoUtc(first.start);
      }
      if (slot === null) throw new ConflictError('No free time to offer yet');
      await deps.jobs.offer({ eventTypeId, slotStartUtc: slot, entryId });
    },

    /** The event was deleted: every live entry ends, offers free their holds. */
    async endForEvent(ownerId: string, eventTypeId: string): Promise<void> {
      const ended = await repository.endForEvent(eventTypeId, clock.now());
      if (ended > 0) await deps.onAvailabilityChange(ownerId);
    },
  };
}

export type WaitlistService = ReturnType<typeof createWaitlistService>;
