import { describe, expect, it, vi } from 'vitest';

import type { OwnerBookingRepository, OwnerBookingRow } from '../owner.repository';
import { attentionOf, createOwnerBookingService } from '../owner.service';

/** Phase 9 M3: needs-attention in the owner's bookings, and the three ways to resolve it. */
const NOW = Date.UTC(2026, 9, 4, 12);
const HOST = '11111111-1111-4111-8111-111111111111';

const row = (overrides: Partial<OwnerBookingRow> = {}): OwnerBookingRow => ({
  id: 'b1',
  uid: 'Uid1',
  createdAt: 0,
  icsUid: 'ics1',
  icsSequence: 0,
  version: 3,
  status: 'CONFIRMED',
  start: Date.UTC(2026, 9, 6, 10),
  end: Date.UTC(2026, 9, 6, 10, 30),
  durationMin: 30,
  title: 'Intro',
  eventTypeId: 'e1',
  hostId: HOST,
  hostIds: [HOST],
  eventKind: 'ONE_ON_ONE',
  hostName: 'Jane',
  username: 'jane',
  eventSlug: 'intro',
  inviteeTimeZone: 'UTC',
  location: { location: null, inviteePhone: null },
  meetingUrl: null,
  externalEventId: 'sch1',
  rescheduleCount: 0,
  rescheduledFromId: null,
  singleUseLinkId: null,
  cancelReason: null,
  cancelledBy: null,
  cancelledAt: null,
  seatLimit: null,
  seatsTaken: 0,
  seriesId: null,
  occurrenceIndex: null,
  recurrenceId: null,
  attendees: [
    {
      id: 'att-1',
      name: 'Sam',
      email: 'sam@example.com',
      isGuest: false,
      timeZone: null,
      noShow: false,
      status: 'CONFIRMED' as const,
      rescheduleCount: 0,
    },
  ],
  answers: [],
  ownerNotes: null,
  emailIssue: null,
  attention: {
    reason: 'GOOGLE_EVENT_MOVED',
    at: NOW - 60_000,
    googleStartUtc: '2026-10-06T15:00:00Z',
    googleEndUtc: '2026-10-06T15:30:00Z',
  },
  ...overrides,
});

function setup(found: OwnerBookingRow) {
  const repository = {
    findByUid: vi.fn(() => Promise.resolve(found)),
    chainOf: vi.fn(() => Promise.resolve({ rows: [], history: [] })),
    emailsOf: vi.fn(() => Promise.resolve([])),
    restoreCalendar: vi.fn(() => Promise.resolve()),
    clearAttention: vi.fn(() => Promise.resolve()),
  };
  const manage = {
    cancelBooking: vi.fn(() => Promise.resolve({} as never)),
    cancelAttendee: vi.fn(() => Promise.resolve({} as never)),
    cancelFuture: vi.fn(() => Promise.resolve({ cancelled: 0 })),
  };
  const afterCommit = vi.fn(() => Promise.resolve());
  const service = createOwnerBookingService({
    repository: repository as unknown as OwnerBookingRepository,
    manage,
    series: { find: vi.fn(() => Promise.resolve(null)) },
    clock: { now: () => NOW },
    afterCommit,
  });
  return { service, repository, manage, afterCommit };
}

describe('attentionOf', () => {
  it('maps a moved flag with Google’s time, a deleted one without, and none to null', () => {
    expect(attentionOf(row())).toEqual({
      reason: 'moved',
      at: '2026-10-04T11:59:00Z',
      googleStartUtc: '2026-10-06T15:00:00Z',
      googleEndUtc: '2026-10-06T15:30:00Z',
    });
    expect(
      attentionOf(
        row({
          attention: {
            reason: 'GOOGLE_EVENT_DELETED',
            at: NOW,
            googleStartUtc: null,
            googleEndUtc: null,
          },
        }),
      ),
    ).toMatchObject({ reason: 'deleted', googleStartUtc: null });
    expect(attentionOf(row({ attention: null }))).toBeNull();
  });
});

describe('resolveAttention', () => {
  it('keep: queues a re-write of the booking’s Google event and clears the flag', async () => {
    const { service, repository, afterCommit } = setup(row());

    await service.resolveAttention(HOST, 'Uid1', 'keep');

    expect(repository.restoreCalendar).toHaveBeenCalledWith({
      bookingId: 'b1',
      hostId: HOST,
      version: 3,
      requestedAt: NOW,
    });
    expect(afterCommit).toHaveBeenCalled();
  });

  it('cancel: runs the normal owner cancellation (emails included), then clears the flag', async () => {
    const { service, repository, manage } = setup(row());

    await service.resolveAttention(HOST, 'Uid1', 'cancel');

    expect(manage.cancelBooking).toHaveBeenCalledWith('b1', {
      by: 'owner',
      reason: null,
      hostId: HOST,
    });
    expect(repository.clearAttention).toHaveBeenCalledWith('b1');
    expect(repository.restoreCalendar).not.toHaveBeenCalled();
  });

  it('dismiss: only clears the flag', async () => {
    const { service, repository, manage } = setup(row());

    await service.resolveAttention(HOST, 'Uid1', 'dismiss');

    expect(repository.clearAttention).toHaveBeenCalledWith('b1');
    expect(manage.cancelBooking).not.toHaveBeenCalled();
    expect(repository.restoreCalendar).not.toHaveBeenCalled();
  });

  it('the normal owner cancel also clears a flag (the drawer’s Cancel uses it)', async () => {
    const { service, repository, manage } = setup(row());

    await service.cancel(HOST, 'Uid1', 'Moved in Google');

    expect(manage.cancelBooking).toHaveBeenCalledWith('b1', {
      by: 'owner',
      reason: 'Moved in Google',
      hostId: HOST,
    });
    expect(repository.clearAttention).toHaveBeenCalledWith('b1');
  });

  it('does nothing for a booking that needs no attention (a repeated click)', async () => {
    const { service, repository, manage } = setup(row({ attention: null }));

    await service.resolveAttention(HOST, 'Uid1', 'keep');

    expect(repository.restoreCalendar).not.toHaveBeenCalled();
    expect(repository.clearAttention).not.toHaveBeenCalled();
    expect(manage.cancelBooking).not.toHaveBeenCalled();
  });
});
