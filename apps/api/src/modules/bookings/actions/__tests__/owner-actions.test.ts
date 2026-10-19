import { describe, expect, it, vi } from 'vitest';

import { AppError, ConflictError, NotFoundError, ValidationError } from '../../../../lib/errors';
import { createEditLocation } from '../edit-location.service';
import { createMarkNoShow } from '../no-show.service';
import { createRequestReschedule, RESCHEDULE_REQUEST_TTL_MS } from '../request-reschedule.service';
import { createResendConfirmation } from '../resend-confirmation.service';

import { BOOKING, fakeDeps, HOST, NOW, record } from './fakes';

const HOUR = 3_600_000;

describe('request reschedule', () => {
  it('cancels, stores a 14-day token and emits the request with the encrypted link and note', async () => {
    const { deps, tx } = fakeDeps(record());

    await createRequestReschedule(deps)(HOST, 'uid-1', { message: 'Sorry!' });

    expect(tx.cancel).toHaveBeenCalledWith(BOOKING, { reason: 'Sorry!', by: 'owner', now: NOW });
    expect(tx.addHistory).toHaveBeenCalledWith(BOOKING, 'RESCHEDULE_REQUESTED', 'owner', {
      message: 'Sorry!',
    });
    expect(tx.addToken).toHaveBeenCalledWith(BOOKING, {
      purpose: 'RESCHEDULE_REQUEST',
      tokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      expiresAt: NOW + RESCHEDULE_REQUEST_TTL_MS,
    });
    expect(tx.outbox).toHaveBeenCalledWith('booking.cancelled', {
      bookingId: BOOKING,
      hostId: HOST,
      version: 2,
      cancelledBy: 'owner',
      rescheduleRequest: {
        link: expect.stringMatching(/\|booking:.*:reschedule\)$/),
        message: 'Sorry!',
      },
    });
    expect(deps.onAvailabilityChange).toHaveBeenCalledWith(HOST);
    expect(deps.afterCommit).toHaveBeenCalled();
  });

  it('refuses a past or already cancelled booking with 409', async () => {
    const past = fakeDeps(record({ start: NOW - HOUR, end: NOW }));
    const cancelled = fakeDeps(record({ status: 'CANCELLED' }));

    await expect(createRequestReschedule(past.deps)(HOST, 'uid-1', {})).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(createRequestReschedule(cancelled.deps)(HOST, 'uid-1', {})).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(past.tx.cancel).not.toHaveBeenCalled();
  });
});

describe('mark no-show', () => {
  const started = record({ start: NOW - HOUR, end: NOW });

  it('refuses before the meeting starts', async () => {
    const { deps, tx } = fakeDeps(record());

    await expect(createMarkNoShow(deps)(HOST, 'uid-1', 'att-1', true)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(tx.setNoShow).not.toHaveBeenCalled();
  });

  it('toggles after the start, records it and emits booking.no-show', async () => {
    const { deps, tx } = fakeDeps(started);

    await createMarkNoShow(deps)(HOST, 'uid-1', 'att-1', true);

    expect(tx.setNoShow).toHaveBeenCalledWith(BOOKING, 'att-1', true);
    expect(tx.addHistory).toHaveBeenCalledWith(BOOKING, 'NO_SHOW_UPDATED', 'owner', {
      attendee: 'sam@example.test',
      noShow: true,
    });
    expect(tx.outbox).toHaveBeenCalledWith('booking.no-show', {
      bookingId: BOOKING,
      hostId: HOST,
      version: 1,
      attendeeEmail: 'sam@example.test',
      noShow: true,
    });
  });

  it('404s for an attendee of another booking', async () => {
    const { deps } = fakeDeps(started);

    await expect(createMarkNoShow(deps)(HOST, 'uid-1', 'att-x', true)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe('edit location', () => {
  const meetReady = vi.fn(() => Promise.resolve(true));

  it('stores the place, clears an old Meet link, bumps the version and emits the update', async () => {
    const { deps, tx } = fakeDeps(record());

    await createEditLocation({ ...deps, meetReady })(HOST, 'uid-1', {
      location: { kind: 'in_person', address: '1 Main St' },
      notify: false,
    });

    expect(tx.changeLocation).toHaveBeenCalledWith(
      BOOKING,
      { location: { kind: 'in_person', address: '1 Main St' }, inviteePhone: null },
      null,
    );
    expect(tx.addHistory).toHaveBeenCalledWith(BOOKING, 'LOCATION_UPDATED', 'owner', {
      from: 'google_meet',
      to: 'in_person',
      notified: false,
    });
    expect(tx.outbox).toHaveBeenCalledWith('booking.location-updated', {
      bookingId: BOOKING,
      hostId: HOST,
      version: 2,
      notify: false,
    });
  });

  it('keeps the Meet link when it stays a Meet', async () => {
    const { deps, tx } = fakeDeps(record());

    await createEditLocation({ ...deps, meetReady })(HOST, 'uid-1', {
      location: { kind: 'google_meet' },
      notify: true,
    });

    expect(tx.changeLocation).toHaveBeenCalledWith(
      BOOKING,
      expect.anything(),
      'https://meet.google.com/abc-defg-hij',
    );
  });

  it('refuses Meet without a Google connection, a call with no number, and ask-the-invitee', async () => {
    const booking = record({ location: { location: null, inviteePhone: null }, meetingUrl: null });
    const { deps } = fakeDeps(booking);
    const edit = createEditLocation({ ...deps, meetReady: () => Promise.resolve(false) });

    await expect(
      edit(HOST, 'uid-1', { location: { kind: 'google_meet' }, notify: true }),
    ).rejects.toMatchObject({ code: 'GOOGLE_NOT_CONNECTED' });
    await expect(
      edit(HOST, 'uid-1', { location: { kind: 'phone_host_calls' }, notify: true }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      edit(HOST, 'uid-1', { location: { kind: 'ask_invitee' }, notify: true }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('refuses a meeting that is over or cancelled', async () => {
    const { deps } = fakeDeps(record({ start: NOW - 2 * HOUR, end: NOW - HOUR }));

    await expect(
      createEditLocation({ ...deps, meetReady })(HOST, 'uid-1', {
        location: { kind: 'in_person', address: '1 Main St' },
        notify: true,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('refuses one date of a series (its dates share one Google event)', async () => {
    const { deps, tx } = fakeDeps(record({ seriesId: 'series-1', occurrenceIndex: 2 }));

    await expect(
      createEditLocation({ ...deps, meetReady })(HOST, 'uid-1', {
        location: { kind: 'in_person', address: '1 Main St' },
        notify: true,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(tx.changeLocation).not.toHaveBeenCalled();
  });
});

describe('resend confirmation', () => {
  const setup = (resends = 0) => {
    const { deps, tx } = fakeDeps(record());
    tx.countHistory.mockResolvedValue(resends);
    const enqueue = vi.fn(() => Promise.resolve());
    const limit = vi.fn(() => Promise.resolve());
    const resend = createResendConfirmation({
      ...deps,
      enqueueEmail: enqueue,
      limit,
      hostEmail: () => Promise.resolve('jane@example.test'),
    });
    return { resend, tx, enqueue, limit };
  };

  it('numbers each resend, sends fresh links to the invitee and records it', async () => {
    const { resend, tx, enqueue, limit } = setup(1);

    await resend(HOST, 'uid-1', 'invitee');

    expect(limit).toHaveBeenCalledWith(BOOKING);
    expect(tx.addToken).toHaveBeenCalledTimes(2);
    expect(enqueue).toHaveBeenCalledWith({
      bookingId: BOOKING,
      version: 1,
      kind: 'confirmation',
      audience: 'invitee',
      to: 'sam@example.test',
      resend: 2,
      links: {
        manage: expect.stringContaining(`booking:${BOOKING}:manage`),
        ics: expect.stringContaining(`booking:${BOOKING}:ics`),
      },
    });
    expect(tx.addHistory).toHaveBeenCalledWith(BOOKING, 'EMAIL_RESENT', 'owner', {
      audience: 'invitee',
      n: 2,
    });
  });

  it('sends the owner copy to the owner, without links', async () => {
    const { resend, enqueue, tx } = setup();

    await resend(HOST, 'uid-1', 'owner');

    expect(tx.addToken).not.toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ audience: 'owner', to: 'jane@example.test', resend: 1 }),
    );
  });

  it('stops at the limit (the limiter throws 429) before doing anything', async () => {
    const { resend, enqueue, limit } = setup();
    limit.mockRejectedValueOnce(new AppError('RATE_LIMITED', 429, 'Too many requests'));

    await expect(resend(HOST, 'uid-1', 'invitee')).rejects.toMatchObject({ status: 429 });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('refuses a cancelled booking', async () => {
    const { deps } = fakeDeps(record({ status: 'CANCELLED' }));
    const resend = createResendConfirmation({
      ...deps,
      enqueueEmail: vi.fn(),
      limit: vi.fn(() => Promise.resolve()),
      hostEmail: () => Promise.resolve('jane@example.test'),
    });

    await expect(resend(HOST, 'uid-1', 'invitee')).rejects.toBeInstanceOf(ConflictError);
  });
});
