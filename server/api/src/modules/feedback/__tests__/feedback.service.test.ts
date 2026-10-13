import { describe, expect, it, vi } from 'vitest';

import { ConflictError, NotFoundError } from '../../../lib/errors';
import { hashToken } from '../../../lib/tokens';
import type { FeedbackRepository, FeedbackTokenRow } from '../feedback.repository';
import { createFeedbackService } from '../feedback.service';

const NOW = Date.UTC(2026, 9, 7, 12);
const TOKEN = 't'.repeat(43);

const tokenRow = (overrides: Partial<FeedbackTokenRow> = {}): FeedbackTokenRow => ({
  purpose: 'FEEDBACK',
  bookingId: 'booking-1',
  expiresAt: new Date(NOW + 1_000),
  revokedAt: null,
  booking: {
    title: 'Intro',
    startUtc: new Date(Date.UTC(2026, 9, 6, 9)),
    endUtc: new Date(Date.UTC(2026, 9, 6, 10)),
    inviteeTimeZone: 'Europe/London',
    hostName: 'Jane',
    hasFeedback: false,
  },
  ...overrides,
});

function setup(row: FeedbackTokenRow | null, saved: 'saved' | 'duplicate' = 'saved') {
  const repository: FeedbackRepository = {
    findToken: vi.fn(() => Promise.resolve(row)),
    save: vi.fn(() => Promise.resolve(saved)),
  };
  return { repository, service: createFeedbackService({ repository, clock: { now: () => NOW } }) };
}

describe('feedback page', () => {
  it('shows the meeting and whether feedback was already given', async () => {
    const { service, repository } = setup(tokenRow());

    expect(await service.view(TOKEN)).toEqual({
      status: 'open',
      title: 'Intro',
      hostName: 'Jane',
      startUtc: '2026-10-06T09:00:00Z',
      endUtc: '2026-10-06T10:00:00Z',
      timeZone: 'Europe/London',
    });
    expect(repository.findToken).toHaveBeenCalledWith(hashToken(TOKEN));
  });

  it('404s an unknown, revoked or other-purpose token, and 410s an expired one', async () => {
    await expect(setup(null).service.view(TOKEN)).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      setup(tokenRow({ revokedAt: new Date(NOW) })).service.view(TOKEN),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(setup(tokenRow({ purpose: 'MANAGE' })).service.view(TOKEN)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(
      setup(tokenRow({ expiresAt: new Date(NOW) })).service.view(TOKEN),
    ).rejects.toMatchObject({ status: 410 });
  });

  it('stores one submission', async () => {
    const { service, repository } = setup(tokenRow());

    await service.submit(TOKEN, { rating: 5, comment: 'Great' });

    expect(repository.save).toHaveBeenCalledWith('booking-1', { rating: 5, comment: 'Great' });
  });

  it('answers 409 to a second submission', async () => {
    const already = setup(tokenRow({ booking: { ...tokenRow().booking, hasFeedback: true } }));
    const racing = setup(tokenRow(), 'duplicate');

    await expect(already.service.submit(TOKEN, { rating: 4 })).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(already.repository.save).not.toHaveBeenCalled();
    await expect(racing.service.submit(TOKEN, { rating: 4 })).rejects.toBeInstanceOf(ConflictError);
  });
});
