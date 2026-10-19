import { describe, expect, it } from 'vitest';

import { eventHostsUpdateSchema } from '../event-hosts';

const A = '7d1c2b3a-0000-4000-8000-000000000001';
const B = '7d1c2b3a-0000-4000-8000-000000000002';

describe('eventHostsUpdateSchema', () => {
  it('accepts a collective event with two hosts', () => {
    const parsed = eventHostsUpdateSchema.safeParse({
      kind: 'COLLECTIVE',
      hosts: [{ userId: A }, { userId: B }],
    });

    expect(parsed.success).toBe(true);
  });

  it('needs at least two hosts for a collective event', () => {
    const parsed = eventHostsUpdateSchema.safeParse({ kind: 'COLLECTIVE', hosts: [{ userId: A }] });

    expect(parsed.success).toBe(false);
  });

  it('refuses duplicate hosts and hosts on a one-on-one event', () => {
    expect(
      eventHostsUpdateSchema.safeParse({
        kind: 'COLLECTIVE',
        hosts: [{ userId: A }, { userId: A }],
      }).success,
    ).toBe(false);
    expect(
      eventHostsUpdateSchema.safeParse({ kind: 'ONE_ON_ONE', hosts: [{ userId: A }] }).success,
    ).toBe(false);
    expect(eventHostsUpdateSchema.safeParse({ kind: 'ONE_ON_ONE', hosts: [] }).success).toBe(true);
  });

  it('takes round robin with priorities and weights, at least two hosts (M3)', () => {
    const hosts = [
      { userId: A, priority: 3, weight: 50 },
      { userId: B, priority: 1, weight: 1000 },
    ];

    expect(eventHostsUpdateSchema.safeParse({ kind: 'ROUND_ROBIN', hosts }).success).toBe(true);
    expect(
      eventHostsUpdateSchema.safeParse({ kind: 'ROUND_ROBIN', hosts: [{ userId: A }] }).success,
    ).toBe(false);
    expect(
      eventHostsUpdateSchema.safeParse({
        kind: 'ROUND_ROBIN',
        hosts: [{ userId: A, priority: 4 }, { userId: B }],
      }).success,
    ).toBe(false);
  });
});
