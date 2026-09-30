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
  profiles: Pick<ProfileRepository, 'findByUsername'>;
  events: PublicRepository;
  questions: Pick<QuestionRepository, 'publicFor'>;
  views: UserViews;
}

export function createPublicService({ profiles, events, questions, views }: PublicServiceDeps) {
  async function host(username: string): Promise<{ id: string; host: PublicHost }> {
    if (usernameIssue(username) !== undefined) throw notFound();
    const user = await profiles.findByUsername(normaliseUsername(username));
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
      // Phase 9: hide events (or the page) while the owner is on vacation.
      const listed = await events.listedEvents(owner.id);
      return { ...owner.host, events: listed.map(toPublicEvent) };
    },

    async event(username: string, slug: string): Promise<PublicEventPage> {
      const owner = await host(username);
      const row = await events.eventBySlug(owner.id, slug);
      const stored = row?.settings;
      if (row === null || stored === null || stored === undefined) throw notFound();
      const settings = fromSettingsRow(settingsRowOf(stored));
      return {
        host: owner.host,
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
        },
      };
    },
  };
}

export type PublicService = ReturnType<typeof createPublicService>;
