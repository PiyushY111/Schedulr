import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';

import { templateRenderer } from '@scheduler/email-engine';
import type { SendEmailInput, TemplateKey } from '@scheduler/email-engine';
import { fromIsoUtc } from '@scheduler/scheduling';
import { DEFAULT_NOTIFICATION_CHANNELS } from '@scheduler/shared';

import type { EffectsView } from '../../processors/booking-effects/repository';
import { attentionEmailInput, createAttentionNotifier } from '../attention-email';

/** Phase 9 M3: the owner's "moved / deleted in Google" email (no database: a fake sendEmail). */
const BOOKING = '0b1c8a1e-3f7e-4c1a-9b7a-2a4f8f7b9c10';
const settings = { webUrl: 'https://app.example.com' };

const view = (overrides: Partial<EffectsView> = {}): EffectsView =>
  ({
    id: BOOKING,
    uid: 'Uid1234567890abcdefghij',
    icsUid: 'ics',
    icsSequence: 0,
    version: 1,
    status: 'CONFIRMED',
    start: fromIsoUtc('2026-10-06T10:00:00Z'),
    end: fromIsoUtc('2026-10-06T10:30:00Z'),
    createdAt: 0,
    title: 'Intro',
    hostId: 'h1',
    hostName: 'Jane Host',
    hostEmail: 'jane@example.com',
    hostTimeZone: 'Europe/London',
    inviteeTimeZone: 'UTC',
    location: { location: null, inviteePhone: null },
    meetingUrl: null,
    cancelReason: null,
    cancelledBy: null,
    hostUsername: 'jane',
    hostTimeFormat: 'H24',
    ownerChannels: DEFAULT_NOTIFICATION_CHANNELS,
    eventSlug: 'intro',
    previous: null,
    attendees: [{ name: 'Sam', email: 'sam@example.com', isGuest: false }],
    answers: [],
    rootBookingId: BOOKING,
    hasDestination: true,
    ...overrides,
  }) as EffectsView;

const moved = {
  bookingId: BOOKING,
  reason: 'GOOGLE_EVENT_MOVED' as const,
  detail: { googleStartUtc: '2026-10-06T15:00:00Z', googleEndUtc: '2026-10-06T15:30:00Z' },
};

const validData = (input: SendEmailInput<TemplateKey>) =>
  templateRenderer.parse(input.template, input.data);

describe('attentionEmailInput', () => {
  it('goes to the owner, links the booking, and carries Google’s new time', () => {
    const input = attentionEmailInput(view(), moved, settings);

    expect(input).toMatchObject({
      template: 'booking.needs-attention',
      to: { email: 'jane@example.com', name: 'Jane Host' },
      category: 'TRANSACTIONAL',
      bookingId: BOOKING,
      dedupeKey: `booking:${BOOKING}:needs-attention:GOOGLE_EVENT_MOVED`,
      data: {
        reason: 'moved',
        bookingUrl: 'https://app.example.com/app/bookings?booking=Uid1234567890abcdefghij',
        googleStartUtc: '2026-10-06T15:00:00Z',
        recipientTimeZone: 'Europe/London',
      },
    });
    expect(() => validData(input)).not.toThrow();
  });

  it('a deleted event has no Google time', () => {
    const input = attentionEmailInput(
      view(),
      {
        bookingId: BOOKING,
        reason: 'GOOGLE_EVENT_DELETED',
        detail: { googleStartUtc: null, googleEndUtc: null },
      },
      settings,
    );

    expect(input.data).toMatchObject({ reason: 'deleted' });
    expect(input.data).not.toHaveProperty('googleStartUtc');
    expect(() => validData(input)).not.toThrow();
  });
});

describe('createAttentionNotifier', () => {
  const logger = pino({ level: 'silent' });

  it('sends for an active booking', async () => {
    const sendEmail = vi.fn(() =>
      Promise.resolve({ messageId: 'm', status: 'QUEUED', deduped: false }),
    );
    const notify = createAttentionNotifier({
      load: () => Promise.resolve(view()),
      sendEmail: sendEmail as never,
      settings,
      logger,
    });

    await notify(moved);

    expect(sendEmail).toHaveBeenCalledOnce();
  });

  it('stays quiet for a booking that is gone or no longer active', async () => {
    const sendEmail = vi.fn();
    const notify = createAttentionNotifier({
      load: vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(view({ status: 'CANCELLED' })),
      sendEmail: sendEmail as never,
      settings,
      logger,
    });

    await notify(moved);
    await notify(moved);

    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('never fails the sync because an email could not be stored (the badge still shows)', async () => {
    const notify = createAttentionNotifier({
      load: () => Promise.resolve(view()),
      sendEmail: vi.fn(() => Promise.reject(new Error('db down'))),
      settings,
      logger,
    });

    await expect(notify(moved)).resolves.toBeUndefined();
  });
});
