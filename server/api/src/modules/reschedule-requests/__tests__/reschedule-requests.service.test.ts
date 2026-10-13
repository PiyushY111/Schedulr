import { describe, expect, it, vi } from 'vitest';

import { NotFoundError } from '../../../lib/errors';
import type { RescheduleRequestRow } from '../reschedule-requests.repository';
import { createRescheduleRequestService } from '../reschedule-requests.service';

const NOW = Date.UTC(2026, 9, 7, 12);

const row = (overrides: Partial<RescheduleRequestRow> = {}): RescheduleRequestRow => ({
  purpose: 'RESCHEDULE_REQUEST',
  expiresAt: new Date(NOW + 1_000),
  revokedAt: null,
  username: 'jane',
  eventSlug: 'intro',
  invitee: { name: 'Sam Lee', email: 'sam@example.test' },
  answers: [{ questionId: 'q1', value: 'Acme' }],
  message: 'Sorry!',
  ...overrides,
});

const service = (found: RescheduleRequestRow | null) =>
  createRescheduleRequestService({
    repository: { find: vi.fn(() => Promise.resolve(found)) },
    clock: { now: () => NOW },
  });

describe('reschedule request prefill', () => {
  it('gives the event page and the invitee’s details to prefill', async () => {
    expect(await service(row()).view('t'.repeat(43))).toEqual({
      username: 'jane',
      eventSlug: 'intro',
      name: 'Sam Lee',
      email: 'sam@example.test',
      answers: { q1: 'Acme' },
      message: 'Sorry!',
    });
  });

  it('404s an unknown, used, expired or other-purpose link', async () => {
    for (const found of [
      null,
      row({ revokedAt: new Date(NOW) }),
      row({ expiresAt: new Date(NOW) }),
      row({ purpose: 'MANAGE' }),
    ]) {
      await expect(service(found).view('t'.repeat(43))).rejects.toBeInstanceOf(NotFoundError);
    }
  });
});
