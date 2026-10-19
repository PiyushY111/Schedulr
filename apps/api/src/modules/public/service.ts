import type { EpochMs } from '@scheduler/scheduling';
import {
  eventLocationsSchema,
  fromSettingsRow,
  normaliseUsername,
  usernameIssue,
} from '@scheduler/shared';
import type {
  PublicEventPage,
  PublicEventSummary,
  PublicHost,
  PublicProfilePage,
  PublicSessionAttendees,
  PublicVacation,
} from '@scheduler/shared';

import { NotFoundError } from '../../lib/errors';
import type { UserViews } from '../auth/auth.mapper';
import { settingsRowOf } from '../event-types/event-settings.repository';
import type { ProfileRepository } from '../profile/profile.repository';
import type { QuestionRepository } from '../questions/repository';

import type { PublicEventRow, PublicRepository } from './repository';

/** One body for every miss (unknown user, reserved name, unknown/inactive/deleted event). */
const notFound = () => new NotFoundError('Not found');

/** Explicit allow-list: nothing else of the event type reaches visitors. */
/** Phase 13 M6: the kinds a waitlist works for (holds are per owner; multi-host is out). */
export const WAITLIST_KINDS: ReadonlySet<string> = new Set(['ONE_ON_ONE', 'GROUP']);

const toPublicEvent = (row: PublicEventRow): PublicEventSummary => ({
  slug: row.slug,
  title: row.title,
  description: row.description,
  durations: row.durations,
  defaultDuration: row.defaultDuration,
  color: row.color,
  locationKinds: (eventLocationsSchema.safeParse(row.locations).data ?? []).map(
    (location) => location.kind,
  ),
});

export interface PublicServiceDeps {
  profiles: Pick<ProfileRepository, 'findPublishedByUsername'>;
  events: PublicRepository;
  questions: Pick<QuestionRepository, 'publicFor'>;
  views: UserViews;
  /** Phase 9 M6: the vacation covering today in the owner's zone (`timeZone`), if any. */
  vacationOf?: (ownerId: string, timeZone: string) => Promise<PublicVacation | null>;
}

const noVacation = () => Promise.resolve(null);

export function createPublicService({
  profiles,
  events,
  questions,
  views,
  vacationOf = noVacation,
}: PublicServiceDeps) {
  async function host(username: string): Promise<{ id: string; host: PublicHost }> {
    if (usernameIssue(username) !== undefined) throw notFound();
    const user = await profiles.findPublishedByUsername(normaliseUsername(username));
    if (user === null) throw notFound();
    const profile = views.publicProfile(user);
    return {
      id: user.id,
      host: {
        username: profile.username,
        name: profile.name,
        bio: profile.bio,
        avatarUrl: profile.avatarUrl,
        timeZone: profile.timeZone,
      },
    };
  }

  return {
    async profile(username: string): Promise<PublicProfilePage> {
      const owner = await host(username);
      // Events stay listed during a vacation: their slots are empty and the page shows a banner.
      const [listed, vacation] = await Promise.all([
        events.listedEvents(owner.id),
        vacationOf(owner.id, owner.host.timeZone),
      ]);
      return { ...owner.host, events: listed.map(toPublicEvent), vacation };
    },

    event: async (username: string, slug: string): Promise<PublicEventPage> => {
      const owner = await host(username);
      return eventPage(owner, await events.eventBySlug(owner.id, slug));
    },

    /**
     * Phase 12: first names of who joined the session at `start` — only for a group event that
     * shows its attendees (anything else is the same 404).
     */
    async sessionAttendees(
      username: string,
      slug: string,
      start: EpochMs,
    ): Promise<PublicSessionAttendees> {
      const owner = await host(username);
      const row = await events.eventBySlug(owner.id, slug);
      const settings = row?.settings;
      if (!settings?.showAttendees || settings.seatLimit === null || row === null) throw notFound();
      const names = await events.sessionAttendeeNames(row.id, start);
      return { firstNames: names.map((name) => name.trim().split(/\s+/)[0] ?? '') };
    },

    /** Phase 11: the booking page of an event a single-use link points at (hidden ones too). */
    eventById: async (username: string, eventTypeId: string): Promise<PublicEventPage> => {
      const owner = await host(username);
      return eventPage(owner, await events.eventById(owner.id, eventTypeId));
    },
  };

  async function eventPage(
    owner: { id: string; host: PublicHost },
    row: Awaited<ReturnType<PublicRepository['eventBySlug']>>,
  ): Promise<PublicEventPage> {
    const stored = row?.settings;
    if (row === null || stored === null || stored === undefined) throw notFound();
    const settings = fromSettingsRow(settingsRowOf(stored));
    const vacation = await vacationOf(owner.id, owner.host.timeZone);
    return {
      host: owner.host,
      vacation,
      event: {
        ...toPublicEvent(row),
        questions: await questions.publicFor(row.id).then((list) =>
          list.map(({ id, type, label, helpText, options, required }) => ({
            id,
            type,
            label,
            helpText,
            options,
            required,
          })),
        ),
        allowGuests: settings.guests.allow,
        maxGuests: settings.guests.allow ? settings.guests.max : 0,
        timeZone: settings.timeZone,
        minNoticeMin: settings.minNoticeMin,
        window: settings.window,
        redirectUrl: settings.redirectUrl,
        seats: settings.seats,
        requiresApproval: settings.approval.required,
        recurring: settings.recurring,
        // Phase 13 M6: one-host events only (an offer holds the owner's time or a seat).
        waitlist: settings.waitlist.enabled && WAITLIST_KINDS.has(row.kind),
      },
    };
  }
}

export type PublicService = ReturnType<typeof createPublicService>;
