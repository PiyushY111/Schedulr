import { eventLocationsSchema, normaliseUsername, usernameIssue } from '@scheduler/shared';
import type { ShareMeta } from '@scheduler/shared';

import { NotFoundError } from '../../lib/errors';

import type { OgImageService } from './og-image.service';
import type { OgCard } from './og-template';
import { initialsOf } from './og-template';
import { qrPng, qrSvg } from './qr.service';
import type { EventCard, ShareRepository } from './share.repository';

export interface ShareServiceDeps {
  repository: ShareRepository;
  og: OgImageService;
  /** WEB_PUBLIC_URL: booking links. */
  webUrl: string;
  /** API_PUBLIC_URL: image links in meta. */
  apiUrl: string;
}

const PLACE: Record<string, string> = {
  in_person: 'In person',
  phone_host_calls: 'Phone call',
  phone_invitee_calls: 'Phone call',
  custom_link: 'Online meeting',
  google_meet: 'Google Meet',
  ask_invitee: 'Your choice of place',
};

const DESCRIPTION_MAX = 200;
const notFound = () => new NotFoundError('Not found');

/** What crawlers get for a secret, missing or inactive event: nothing that names it. */
const GENERIC: Omit<ShareMeta, 'url'> = {
  title: 'Book a time',
  description: 'Pick a time that works for you.',
  image: null,
  noindex: true,
};

const minutes = (durations: readonly number[]) =>
  durations.length === 1
    ? `${String(durations[0])} min`
    : `${durations.slice(0, -1).join(', ')} or ${String(durations.at(-1))} min`;

/** A secret event's card names nobody and nothing: it may be shared, never described. */
function eventCardOf(event: EventCard): OgCard {
  if (event.secret)
    return {
      heading: 'Book a time',
      kicker: event.hostName,
      facts: [],
      initials: initialsOf(event.hostName),
    };
  const [first] = eventLocationsSchema.safeParse(event.locations).data ?? [];
  const facts = [
    minutes(event.durations),
    ...(first === undefined ? [] : [PLACE[first.kind] ?? 'Online meeting']),
    ...(event.seatLimit === null ? [] : [`Group · up to ${String(event.seatLimit)} people`]),
  ];
  return {
    heading: event.title,
    kicker: event.hostName,
    facts,
    initials: initialsOf(event.hostName),
  };
}

/**
 * Phase 12 M5: everything that shares an event or a profile — QR codes of the booking link,
 * Open Graph images (cached by content hash) and the meta tags the edge puts in `<head>`. Only
 * public, live events of verified owners; secret events are never described.
 */
export function createShareService({ repository, og, webUrl, apiUrl }: ShareServiceDeps) {
  const username = (raw: string) =>
    usernameIssue(raw) === undefined ? normaliseUsername(raw) : null;

  async function event(rawUsername: string, slug: string): Promise<EventCard | null> {
    const name = username(rawUsername);
    return name === null ? null : repository.eventCard(name, slug);
  }

  const bookingUrl = (card: EventCard) => `${webUrl}/${card.username}/${card.slug}`;

  return {
    /** The booking link with `utm_source=qr`, as SVG or PNG. */
    async qr(rawUsername: string, slug: string, format: 'svg' | 'png', size: number) {
      const card = await event(rawUsername, slug);
      if (card === null) throw notFound();
      const url = `${bookingUrl(card)}?utm_source=qr`;
      return format === 'svg'
        ? { body: await qrSvg(url), contentType: 'image/svg+xml' }
        : { body: await qrPng(url, size), contentType: 'image/png' };
    },

    async eventImage(rawUsername: string, slug: string) {
      const card = await event(rawUsername, slug);
      if (card === null) throw notFound();
      return og.png(eventCardOf(card));
    },

    async profileImage(rawUsername: string) {
      const name = username(rawUsername);
      const profile = name === null ? null : await repository.profileCard(name);
      if (profile === null) throw notFound();
      return og.png({
        heading: profile.name,
        kicker: 'Book a time with',
        facts: [],
        initials: initialsOf(profile.name),
      });
    },

    async eventMeta(rawUsername: string, slug: string): Promise<ShareMeta> {
      const card = await event(rawUsername, slug);
      const url = `${webUrl}/${rawUsername}/${slug}`;
      if (card === null || card.secret) return { ...GENERIC, url };
      const hash = og.hashOf(eventCardOf(card));
      return {
        title: `${card.title} · ${card.hostName}`,
        description: (card.description ?? `Book ${card.title} with ${card.hostName}.`).slice(
          0,
          DESCRIPTION_MAX,
        ),
        image: `${apiUrl}/api/v1/public/${card.username}/${card.slug}/og.png?v=${hash}`,
        url: bookingUrl(card),
        noindex: false,
      };
    },

    async profileMeta(rawUsername: string): Promise<ShareMeta> {
      const name = username(rawUsername);
      const profile = name === null ? null : await repository.profileCard(name);
      const url = `${webUrl}/${rawUsername}`;
      if (profile === null) return { ...GENERIC, url };
      const hash = og.hashOf({
        heading: profile.name,
        kicker: 'Book a time with',
        facts: [],
        initials: initialsOf(profile.name),
      });
      return {
        title: `${profile.name} · Book a time`,
        description: (profile.bio ?? `Book a time with ${profile.name}.`).slice(0, DESCRIPTION_MAX),
        image: `${apiUrl}/api/v1/public/${profile.username}/og.png?v=${hash}`,
        url: `${webUrl}/${profile.username}`,
        noindex: false,
      };
    },
  };
}

export type ShareService = ReturnType<typeof createShareService>;
