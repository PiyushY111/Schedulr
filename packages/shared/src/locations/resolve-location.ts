import type { Location } from './schema';

export type MeetStatus = 'pending' | 'success' | 'failure' | 'none';

export interface LocationContext {
  /** From the calendar writer (Google Meet). */
  meetingUrl?: string | null | undefined;
  meetStatus?: MeetStatus | undefined;
  /** From the booking form (Phase 6). */
  inviteePhone?: string | null | undefined;
  inviteeAnswer?: string | null | undefined;
  hostName?: string | null | undefined;
}

export type Audience = 'invitee' | 'host';

export interface ResolvedLocation {
  kind: Location['kind'] | 'none';
  /** "Google Meet", "Phone call", "In person", … */
  label: string;
  /** Plain text for .ics LOCATION, the text part of emails, Google's `location`. */
  text: string;
  /** Clickable link for pages and emails (https or tel:), or null. */
  href: string | null;
}

const tel = (number: string) => `tel:${number}`;

/**
 * One rendering of a location for pages, emails, .ics files and Google events. Plain strings:
 * HTML escaping happens in templates, never here.
 */
export function resolveLocation(
  location: Location | null,
  ctx: LocationContext,
  audience: Audience,
): ResolvedLocation {
  if (location === null) {
    return {
      kind: 'none',
      label: 'Location',
      text: 'Details will be shared by the host',
      href: null,
    };
  }
  switch (location.kind) {
    case 'in_person': {
      const text = location.notes ? `${location.address} (${location.notes})` : location.address;
      return { kind: location.kind, label: 'In person', text, href: null };
    }
    case 'phone_host_calls': {
      const phone = ctx.inviteePhone ?? null;
      if (audience === 'host') {
        return {
          kind: location.kind,
          label: 'Phone call',
          text: phone ? `Call ${phone}` : 'Call the invitee',
          href: phone ? tel(phone) : null,
        };
      }
      const host = ctx.hostName ?? 'The host';
      return {
        kind: location.kind,
        label: 'Phone call',
        text: phone ? `${host} will call you at ${phone}` : `${host} will call you`,
        href: null,
      };
    }
    case 'phone_invitee_calls':
      return audience === 'invitee'
        ? {
            kind: location.kind,
            label: 'Phone call',
            text: `Call ${location.phoneNumber}`,
            href: tel(location.phoneNumber),
          }
        : {
            kind: location.kind,
            label: 'Phone call',
            text: `Invitee will call you at ${location.phoneNumber}`,
            href: null,
          };
    case 'custom_link':
      return {
        kind: location.kind,
        label: location.label ?? 'Online meeting',
        text: location.label ? `${location.label}: ${location.url}` : location.url,
        href: location.url,
      };
    case 'google_meet': {
      const url = ctx.meetingUrl ?? null;
      if (ctx.meetStatus === 'failure')
        return {
          kind: location.kind,
          label: 'Google Meet',
          text: 'Google Meet link unavailable',
          href: null,
        };
      if (url !== null && (ctx.meetStatus === undefined || ctx.meetStatus === 'success')) {
        return { kind: location.kind, label: 'Google Meet', text: url, href: url };
      }
      return {
        kind: location.kind,
        label: 'Google Meet',
        text: 'Link will be sent shortly',
        href: null,
      };
    }
    case 'ask_invitee':
      return {
        kind: location.kind,
        label: 'Location',
        text:
          ctx.inviteeAnswer ??
          (location.prompt ? `Invitee will say: ${location.prompt}` : 'The invitee will say where'),
        href: null,
      };
  }
}
