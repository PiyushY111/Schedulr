import { z } from 'zod';

/** Phase 13: how many hosts one event may have (the owner plus co-hosts). */
export const EVENT_HOSTS_MAX = 20;
/** Phase 13: kinds the hosts endpoint sets. */
export const HOST_MODES = ['ONE_ON_ONE', 'COLLECTIVE', 'ROUND_ROBIN'] as const;
export type HostMode = (typeof HOST_MODES)[number];
/** A collective or round-robin event needs at least two hosts. */
export const COLLECTIVE_MIN_HOSTS = 2;
/** Round-robin priority: 1 low · 2 medium · 3 high (only the highest free priority is used). */
export const HOST_PRIORITIES = [1, 2, 3] as const;

const hostEntrySchema = z.strictObject({
  userId: z.uuid(),
  /** Round robin (M3): 1 low · 2 medium · 3 high. Ignored by collective events. */
  priority: z.int().min(1).max(3).optional(),
  /** Round robin (M3): relative share. Ignored by collective events. */
  weight: z.int().min(1).max(1000).optional(),
});

/**
 * `PUT /event-types/:id/hosts`. ONE_ON_ONE: the owner hosts alone (`hosts` must be empty).
 * COLLECTIVE: every listed host attends; the owner, if listed, is the organizer. ROUND_ROBIN: one
 * listed host per booking, by priority, then weight, then who was booked least recently.
 */
export const eventHostsUpdateSchema = z
  .strictObject({
    kind: z.enum(HOST_MODES),
    hosts: z.array(hostEntrySchema).max(EVENT_HOSTS_MAX),
  })
  .superRefine((value, ctx) => {
    const ids = value.hosts.map((host) => host.userId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', path: ['hosts'], message: 'List each host once' });
    }
    if (value.kind === 'ONE_ON_ONE' && ids.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['hosts'],
        message: 'A one-on-one event has no extra hosts',
      });
    }
    if (value.kind !== 'ONE_ON_ONE' && ids.length < COLLECTIVE_MIN_HOSTS) {
      ctx.addIssue({
        code: 'custom',
        path: ['hosts'],
        message: `Choose at least ${String(COLLECTIVE_MIN_HOSTS)} hosts`,
      });
    }
  });
export type EventHostsUpdate = z.infer<typeof eventHostsUpdateSchema>;

export const eventHostSchema = z.strictObject({
  userId: z.uuid(),
  name: z.string(),
  email: z.string(),
  avatarUrl: z.string().nullable(),
  role: z.enum(['OWNER', 'CO_HOST']),
  /** False once a co-host was removed from the team (they no longer count). */
  active: z.boolean(),
  priority: z.int(),
  weight: z.int(),
});
export type EventHost = z.infer<typeof eventHostSchema>;

/** `GET /event-types/:id/hosts`: the kind and its assigned hosts (empty for one-on-one). */
export const eventHostsSchema = z.strictObject({
  kind: z.enum(['ONE_ON_ONE', 'GROUP', 'COLLECTIVE', 'ROUND_ROBIN']),
  hosts: z.array(eventHostSchema),
});
export type EventHosts = z.infer<typeof eventHostsSchema>;
