import { beforeEach, describe, expect, it } from 'vitest';

import {
  buildEmailMessage,
  createAttendee,
  createBooking,
  createEventType,
  createOwner,
} from '@scheduler/testing';

import {
  recordBounce,
  recordComplaint,
  recordFailure,
  recordSuppressed,
} from '../bounce/record-problem';
import { InvalidTransitionError } from '../errors';

import { useHarness } from './harness';

const NOW = Date.UTC(2026, 9, 4, 10);
const DAY = 86_400_000;
const h = useHarness();
const deps = () => ({ store: h.store, clock: { now: () => NOW } });

let bookingId: string;
let inviteeEmail: string;
let ownerEmail: string;

beforeEach(async () => {
  const { user } = await createOwner(h.prisma);
  ownerEmail = user.email;
  const eventType = await createEventType(h.prisma, user.id);
  ({ id: bookingId } = await createBooking(h.prisma, {
    hostId: user.id,
    eventTypeId: eventType.id,
  }));
  ({ email: inviteeEmail } = await createAttendee(h.prisma, bookingId));
});

const message = (
  status: 'SENDING' | 'SENT' | 'DEFERRED' | 'QUEUED',
  toEmail = inviteeEmail,
  withBooking = true,
) =>
  h.prisma.emailMessage.create({
    data: buildEmailMessage({ status, toEmail, ...(withBooking ? { bookingId } : {}) }),
  });

const state = async (id: string) => ({
  message: await h.prisma.emailMessage.findUniqueOrThrow({
    where: { id },
    include: { events: true },
  }),
  suppressions: await h.prisma.suppression.findMany(),
  booking: await h.prisma.booking.findUniqueOrThrow({ where: { id: bookingId } }),
});

describe('recordBounce', () => {
  it('hard (sync): BOUNCED + ALL/HARD_BOUNCE + booking flagged, in one go', async () => {
    const { id } = await message('SENDING');

    const applied = await recordBounce(deps(), {
      messageId: id,
      toEmail: inviteeEmail,
      from: ['SENDING'],
      bounce: 'hard',
      detail: { smtpCode: 550, enhancedStatus: '5.1.1' },
    });

    const { message: row, suppressions, booking } = await state(id);
    expect(applied).toBe(true);
    expect(row.status).toBe('BOUNCED');
    expect(row.events).toMatchObject([
      { type: 'BOUNCED_SYNC', detail: { smtpCode: 550, bounce: 'hard' } },
    ]);
    expect(suppressions).toMatchObject([
      { email: inviteeEmail, scope: 'ALL', reason: 'HARD_BOUNCE', sourceMessageId: id },
    ]);
    expect(booking).toMatchObject({ emailIssue: 'BOUNCED', emailIssueAt: new Date(NOW) });
  });

  it('async (after SENT) records BOUNCED_ASYNC; a repeat report is a no-op', async () => {
    const { id } = await message('SENT');
    const bounce = {
      messageId: id,
      toEmail: inviteeEmail,
      from: ['SENT'] as const,
      bounce: 'hard' as const,
    };

    expect(await recordBounce(deps(), bounce)).toBe(true);
    expect(await recordBounce(deps(), bounce)).toBe(false);

    const { message: row, suppressions } = await state(id);
    expect(row.events.map((event) => event.type)).toEqual(['BOUNCED_ASYNC']);
    expect(suppressions).toHaveLength(1);
  });

  it('policy: BOUNCED and flagged, but never suppressed', async () => {
    const { id } = await message('SENDING');

    await recordBounce(deps(), {
      messageId: id,
      toEmail: inviteeEmail,
      from: ['SENDING'],
      bounce: 'policy',
    });

    const { suppressions, booking } = await state(id);
    expect(suppressions).toEqual([]);
    expect(booking.emailIssue).toBe('BOUNCED');
  });

  it('soft: suppresses only on the third mailbox-full in 7 days', async () => {
    const bounceSoft = async () => {
      const { id } = await message('SENDING');
      await recordBounce(deps(), {
        messageId: id,
        toEmail: inviteeEmail,
        from: ['SENDING'],
        bounce: 'soft',
      });
    };

    await bounceSoft();
    await bounceSoft();
    expect(await h.prisma.suppression.count()).toBe(0);
    await bounceSoft();
    expect(await h.prisma.suppression.count()).toBe(1);
  });

  it('a hard bounce upgrades an existing unsubscribe', async () => {
    await h.prisma.suppression.create({
      data: { email: inviteeEmail, scope: 'ALL', reason: 'UNSUBSCRIBE' },
    });
    const { id } = await message('SENDING');

    await recordBounce(deps(), {
      messageId: id,
      toEmail: inviteeEmail,
      from: ['SENDING'],
      bounce: 'hard',
    });

    expect((await h.prisma.suppression.findFirstOrThrow()).reason).toBe('HARD_BOUNCE');
  });

  it('keeps an existing complaint when a bounce arrives', async () => {
    await h.prisma.suppression.create({
      data: { email: inviteeEmail, scope: 'ALL', reason: 'COMPLAINT' },
    });
    const { id } = await message('SENDING');

    await recordBounce(deps(), {
      messageId: id,
      toEmail: inviteeEmail,
      from: ['SENDING'],
      bounce: 'hard',
    });

    expect((await h.prisma.suppression.findFirstOrThrow()).reason).toBe('COMPLAINT');
  });

  it("the owner's own bounce does not flag the booking", async () => {
    const { id } = await message('SENDING', ownerEmail);

    await recordBounce(deps(), {
      messageId: id,
      toEmail: ownerEmail,
      from: ['SENDING'],
      bounce: 'hard',
    });

    expect((await state(id)).booking.emailIssue).toBeNull();
  });

  it('a message without a booking is fine', async () => {
    const { id } = await message('SENDING', 'someone@example.test', false);

    expect(
      await recordBounce(deps(), {
        messageId: id,
        toEmail: 'someone@example.test',
        from: ['SENDING'],
        bounce: 'hard',
      }),
    ).toBe(true);
  });

  it('refuses a transition the state machine does not allow', async () => {
    await expect(
      recordBounce(deps(), {
        messageId: 'x',
        toEmail: inviteeEmail,
        from: ['QUEUED'],
        bounce: 'hard',
      }),
    ).rejects.toThrow(InvalidTransitionError);
  });
});

describe('recordComplaint / recordFailure / recordSuppressed', () => {
  it('complaint: COMPLAINED + ALL/COMPLAINT + flagged', async () => {
    const { id } = await message('SENT');

    await recordComplaint(deps(), {
      messageId: id,
      toEmail: inviteeEmail,
      detail: { feedbackType: 'abuse' },
    });

    const { message: row, suppressions, booking } = await state(id);
    expect(row.status).toBe('COMPLAINED');
    expect(suppressions).toMatchObject([{ reason: 'COMPLAINT' }]);
    expect(booking.emailIssue).toBe('COMPLAINED');
  });

  it('failure: FAILED + flagged, no suppression', async () => {
    const { id } = await message('DEFERRED');

    await recordFailure(deps(), {
      messageId: id,
      from: ['DEFERRED', 'SENDING'],
      detail: { reason: 'expired' },
    });

    const { message: row, suppressions, booking } = await state(id);
    expect(row.status).toBe('FAILED');
    expect(suppressions).toEqual([]);
    expect(booking.emailIssue).toBe('FAILED');
  });

  it('suppressed after queueing: SUPPRESSED + flagged', async () => {
    const { id } = await message('QUEUED');

    await recordSuppressed(deps(), { messageId: id, from: ['QUEUED'] });

    expect((await state(id)).booking.emailIssue).toBe('SUPPRESSED');
  });

  it('failure refuses a terminal source status', async () => {
    await expect(recordFailure(deps(), { messageId: 'x', from: ['SENT'] })).rejects.toThrow(
      InvalidTransitionError,
    );
    await expect(recordSuppressed(deps(), { messageId: 'x', from: ['SENT'] })).rejects.toThrow(
      InvalidTransitionError,
    );
  });
});

describe('store delivery helpers', () => {
  it('loadForDelivery returns the message with its booking status', async () => {
    const { id } = await message('QUEUED');
    await h.prisma.booking.update({
      where: { id: bookingId },
      data: { status: 'CANCELLED', cancelledAt: new Date(NOW), cancelledBy: 'owner' },
    });

    expect(await h.store.loadForDelivery(id)).toMatchObject({
      id,
      status: 'QUEUED',
      bookingStatus: 'CANCELLED',
      attempts: 0,
      firstAttemptAt: null,
      htmlBody: '<p>Confirmed</p>',
    });
    expect(await h.store.loadForDelivery('00000000-0000-4000-8000-000000000000')).toBeNull();
  });

  it('postpone moves nextAttemptAt and logs the event without changing status', async () => {
    const { id } = await message('QUEUED');

    await h.store.postpone(id, NOW + DAY, { type: 'THROTTLED', detail: { reason: 'warmup' } }, NOW);

    const { message: row } = await state(id);
    expect(row).toMatchObject({
      status: 'QUEUED',
      nextAttemptAt: new Date(NOW + DAY),
      attempts: 0,
    });
    expect(row.events).toMatchObject([{ type: 'THROTTLED' }]);
  });

  it('finds a message by its Message-ID header', async () => {
    const created = await message('SENT');

    expect(await h.store.findByMessageIdHeader(created.messageIdHdr)).toEqual({
      id: created.id,
      status: 'SENT',
    });
    expect(await h.store.findByMessageIdHeader('<nope@x>')).toBeNull();
  });
});

describe('cancelPending', () => {
  it("cancels a booking's pending stale messages only", async () => {
    const reminder = await h.prisma.emailMessage.create({
      data: buildEmailMessage({
        status: 'QUEUED',
        bookingId,
        templateKey: 'booking.reminder',
        category: 'REMINDER',
      }),
    });
    const deferred = await h.prisma.emailMessage.create({
      data: buildEmailMessage({
        status: 'DEFERRED',
        bookingId,
        templateKey: 'booking.confirmed.invitee',
      }),
    });
    const sent = await h.prisma.emailMessage.create({
      data: buildEmailMessage({
        status: 'SENT',
        bookingId,
        templateKey: 'booking.reminder',
        category: 'REMINDER',
      }),
    });
    const cancellation = await h.prisma.emailMessage.create({
      data: buildEmailMessage({ status: 'QUEUED', bookingId, templateKey: 'booking.cancelled' }),
    });

    expect(
      await h.store.cancelPending(
        bookingId,
        ['booking.reminder', 'booking.confirmed.invitee'],
        NOW,
      ),
    ).toBe(2);

    const statuses = await h.prisma.emailMessage.findMany({ select: { id: true, status: true } });
    const statusOf = (id: string) => statuses.find((row) => row.id === id)?.status;
    expect([
      statusOf(reminder.id),
      statusOf(deferred.id),
      statusOf(sent.id),
      statusOf(cancellation.id),
    ]).toEqual(['CANCELLED', 'CANCELLED', 'SENT', 'QUEUED']);
  });
});
