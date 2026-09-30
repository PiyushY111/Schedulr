import { z } from 'zod';

export const LOCATION_KINDS = [
  'in_person',
  'phone_host_calls',
  'phone_invitee_calls',
  'custom_link',
  'google_meet',
  'ask_invitee',
] as const;
export type LocationKind = (typeof LOCATION_KINDS)[number];

/** Kinds that may appear more than once on an event (several offices, several links). */
const REPEATABLE = new Set<LocationKind>(['in_person', 'custom_link']);
export const MAX_LOCATIONS = 5;

const E164 = /^\+[1-9]\d{6,14}$/;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/** `+44 20 7946-0958` → `+442079460958`; stored and checked in E.164. */
const e164 = z
  .string()
  .transform((value) => value.replace(/[\s-]/g, ''))
  .refine((value) => E164.test(value), 'Use an international number, like +44 20 7946 0958');

function isPublicHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname;
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      host !== 'localhost' &&
      !host.endsWith('.localhost') &&
      !IPV4.test(host) &&
      !host.startsWith('[')
    );
  } catch {
    return false;
  }
}

/** An https link to a public host: no http:, no user:pass@, no localhost or IP literals. */
const meetingUrl = z
  .string()
  .trim()
  .max(2048, 'Use a shorter link')
  .refine(isPublicHttpsUrl, 'Use a full https:// link to a public website');

export const locationSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('in_person'),
    address: z.string().trim().min(3, 'Add an address').max(300, 'Use at most 300 characters'),
    notes: z.string().trim().max(500, 'Use at most 500 characters').optional(),
  }),
  /** The invitee gives a number when booking (Phase 6 form); the host calls them. */
  z.strictObject({ kind: z.literal('phone_host_calls') }),
  /** The host's number is shown to the invitee. */
  z.strictObject({ kind: z.literal('phone_invitee_calls'), phoneNumber: e164 }),
  z.strictObject({
    kind: z.literal('custom_link'),
    url: meetingUrl,
    label: z.string().trim().max(60, 'Use at most 60 characters').optional(),
  }),
  z.strictObject({ kind: z.literal('google_meet') }),
  z.strictObject({
    kind: z.literal('ask_invitee'),
    prompt: z.string().trim().max(200, 'Use at most 200 characters').optional(),
  }),
]);

export type Location = z.infer<typeof locationSchema>;
export type LocationInput = z.input<typeof locationSchema>;

/** An event's locations in display order; `[]` means "details will be shared by the host". */
export const eventLocationsSchema = z
  .array(locationSchema)
  .max(MAX_LOCATIONS, `Add at most ${String(MAX_LOCATIONS)} locations`)
  .superRefine((locations, ctx) => {
    const seen = new Set<LocationKind>();
    locations.forEach((location, index) => {
      if (seen.has(location.kind) && !REPEATABLE.has(location.kind)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'kind'],
          message: 'This location type can be added once',
        });
      }
      seen.add(location.kind);
    });
  });
