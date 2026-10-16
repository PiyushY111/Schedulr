import { describe, expect, it } from 'vitest';

import { resolveLocation } from '../resolve-location';
import type { Audience, LocationContext } from '../resolve-location';
import { eventLocationsSchema, locationSchema } from '../schema';
import type { Location } from '../schema';

describe('locationSchema', () => {
  it.each([
    { kind: 'in_person', address: '221B Baker Street, London', notes: 'Ring twice' },
    { kind: 'phone_host_calls' },
    { kind: 'phone_invitee_calls', phoneNumber: '+44 20 7946-0958' },
    { kind: 'custom_link', url: 'https://zoom.us/j/123', label: 'Zoom' },
    { kind: 'google_meet' },
    { kind: 'ask_invitee', prompt: 'Where should we meet?' },
  ])('accepts %j', (location) => {
    expect(locationSchema.safeParse(location).success).toBe(true);
  });

  it('stores phone numbers in E.164', () => {
    expect(
      locationSchema.parse({ kind: 'phone_invitee_calls', phoneNumber: '+44 20 7946-0958' }),
    ).toEqual({ kind: 'phone_invitee_calls', phoneNumber: '+442079460958' });
  });

  it.each([
    [{ kind: 'custom_link', url: 'http://zoom.us/j/1' }, ['url']],
    [{ kind: 'custom_link', url: 'https://user:pw@x.com' }, ['url']],
    [{ kind: 'custom_link', url: 'https://127.0.0.1/call' }, ['url']],
    [{ kind: 'custom_link', url: 'https://localhost/call' }, ['url']],
    [{ kind: 'custom_link', url: 'not a url' }, ['url']],
    [{ kind: 'phone_invitee_calls', phoneNumber: '12345' }, ['phoneNumber']],
    [{ kind: 'in_person', address: 'x' }, ['address']],
    [{ kind: 'teleport' }, ['kind']],
  ])('rejects %j at %j', (location, path) => {
    const result = locationSchema.safeParse(location);

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(path);
  });
});

describe('eventLocationsSchema', () => {
  it('allows none, repeatable in-person/link, and at most 5', () => {
    const office = { kind: 'in_person', address: 'Office A' };
    expect(eventLocationsSchema.safeParse([]).success).toBe(true);
    expect(
      eventLocationsSchema.safeParse([office, { ...office, address: 'Office B' }]).success,
    ).toBe(true);
    expect(eventLocationsSchema.safeParse(Array.from({ length: 6 }, () => office)).success).toBe(
      false,
    );
  });

  it('refuses two of a single-use kind, on the second one', () => {
    const result = eventLocationsSchema.safeParse([
      { kind: 'google_meet' },
      { kind: 'google_meet' },
    ]);

    expect(result.error?.issues[0]).toMatchObject({
      path: [1, 'kind'],
      message: 'This location type can be added once',
    });
  });
});

type Row = [
  string,
  Location | null,
  LocationContext,
  Audience,
  { text: string; href: string | null },
];

const rows: Row[] = [
  ['nothing', null, {}, 'invitee', { text: 'Details will be shared by the host', href: null }],
  [
    'in person',
    { kind: 'in_person', address: '221B Baker St', notes: 'Ring twice' },
    {},
    'host',
    { text: '221B Baker St (Ring twice)', href: null },
  ],
  [
    'in person, no notes',
    { kind: 'in_person', address: '221B Baker St' },
    {},
    'invitee',
    { text: '221B Baker St', href: null },
  ],
  [
    'host calls (invitee)',
    { kind: 'phone_host_calls' },
    { inviteePhone: '+15550100', hostName: 'Jane' },
    'invitee',
    { text: 'Jane will call you at +15550100', href: null },
  ],
  [
    'host calls (host)',
    { kind: 'phone_host_calls' },
    { inviteePhone: '+15550100' },
    'host',
    { text: 'Call +15550100', href: 'tel:+15550100' },
  ],
  [
    'host calls, no number yet',
    { kind: 'phone_host_calls' },
    {},
    'invitee',
    { text: 'The host will call you', href: null },
  ],
  [
    'host calls, no number (host)',
    { kind: 'phone_host_calls' },
    {},
    'host',
    { text: 'Call the invitee', href: null },
  ],
  [
    'invitee calls (invitee)',
    { kind: 'phone_invitee_calls', phoneNumber: '+15550100' },
    {},
    'invitee',
    { text: 'Call +15550100', href: 'tel:+15550100' },
  ],
  [
    'invitee calls (host)',
    { kind: 'phone_invitee_calls', phoneNumber: '+15550100' },
    {},
    'host',
    { text: 'Invitee will call you at +15550100', href: null },
  ],
  [
    'custom link with label',
    { kind: 'custom_link', url: 'https://zoom.us/j/1', label: 'Zoom' },
    {},
    'invitee',
    { text: 'Zoom: https://zoom.us/j/1', href: 'https://zoom.us/j/1' },
  ],
  [
    'custom link',
    { kind: 'custom_link', url: 'https://zoom.us/j/1' },
    {},
    'host',
    { text: 'https://zoom.us/j/1', href: 'https://zoom.us/j/1' },
  ],
  [
    'Meet ready',
    { kind: 'google_meet' },
    { meetingUrl: 'https://meet.google.com/a', meetStatus: 'success' },
    'invitee',
    { text: 'https://meet.google.com/a', href: 'https://meet.google.com/a' },
  ],
  [
    'Meet pending',
    { kind: 'google_meet' },
    { meetStatus: 'pending' },
    'host',
    { text: 'Link will be sent shortly', href: null },
  ],
  [
    'Meet failed',
    { kind: 'google_meet' },
    { meetingUrl: 'https://meet.google.com/a', meetStatus: 'failure' },
    'invitee',
    { text: 'Google Meet link unavailable', href: null },
  ],
  [
    'Meet, no status',
    { kind: 'google_meet' },
    {},
    'invitee',
    { text: 'Link will be sent shortly', href: null },
  ],
  [
    'ask invitee, answered',
    { kind: 'ask_invitee' },
    { inviteeAnswer: 'Café Nero' },
    'host',
    { text: 'Café Nero', href: null },
  ],
  [
    'ask invitee, prompt',
    { kind: 'ask_invitee', prompt: 'Where?' },
    {},
    'invitee',
    { text: 'Invitee will say: Where?', href: null },
  ],
  [
    'ask invitee, bare',
    { kind: 'ask_invitee' },
    {},
    'invitee',
    { text: 'The invitee will say where', href: null },
  ],
];

describe('resolveLocation', () => {
  it.each(rows)('%s', (_label, location, ctx, audience, expected) => {
    expect(resolveLocation(location, ctx, audience)).toMatchObject(expected);
  });
});
