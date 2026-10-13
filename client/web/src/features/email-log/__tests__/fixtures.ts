import type { EmailMessageDetail, EmailMessageListItem } from '@scheduler/shared';

export const MESSAGE_ID = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';

export const listItem = (overrides: Partial<EmailMessageListItem> = {}): EmailMessageListItem => ({
  id: MESSAGE_ID,
  to: 'sam@example.test',
  toName: 'Sam Lee',
  subject: 'Confirmed: Intro with Asha Rao',
  category: 'TRANSACTIONAL',
  status: 'SENT',
  templateKey: 'booking.confirmed.invitee',
  createdAt: '2026-10-12T04:30:00.000Z',
  sentAt: '2026-10-12T04:30:05.000Z',
  bookingId: '11111111-1111-4111-8111-111111111111',
  resentFromId: null,
  lastEvent: { type: 'SENT', at: '2026-10-12T04:30:05.000Z', summary: '250 2.0.0 OK' },
  ...overrides,
});

/** Every timeline event type the log knows. */
export const ALL_EVENT_TYPES = [
  'QUEUED',
  'TEMPLATE_FALLBACK',
  'THROTTLED',
  'SENDING',
  'DEFERRED',
  'REQUEUED',
  'SENT',
  'BOUNCED_SYNC',
  'BOUNCED_ASYNC',
  'COMPLAINED',
  'FAILED',
  'SUPPRESSED',
  'CANCELLED',
  'UNSUBSCRIBED',
  'OPENED',
  'CLICKED',
  'SUPPRESSION_REMOVED',
] as const;

export const detail = (overrides: Partial<EmailMessageDetail> = {}): EmailMessageDetail => ({
  ...listItem(),
  fromEmail: 'bookings@mail.scheduler.test',
  fromName: 'Asha Rao via Scheduler',
  replyTo: 'asha@example.test',
  messageIdHdr: `<${MESSAGE_ID}@mail.scheduler.test>`,
  attempts: 2,
  mxHost: 'mx.example.test',
  lastResponse: '250 2.0.0 OK',
  html: '<p>Confirmed</p>',
  text: 'Confirmed',
  bodyPurgedAt: null,
  hasHeaders: true,
  trackingEnabled: false,
  bookingUid: 'bk7Fq2kLm9Xp4Rt8Vw1Yz3',
  resends: [],
  events: [
    { id: 'e1', type: 'QUEUED', at: '2026-10-12T04:30:00.000Z', summary: null, detail: null },
    {
      id: 'e2',
      type: 'DEFERRED',
      at: '2026-10-12T04:30:02.000Z',
      summary: '421 try later',
      detail: {
        smtpCode: 421,
        mxHost: 'mx.example.test',
        nextAttemptAt: '2026-10-12T04:35:02.000Z',
      },
    },
    {
      id: 'e3',
      type: 'SENT',
      at: '2026-10-12T04:35:05.000Z',
      summary: '250 2.0.0 OK',
      detail: { smtpCode: 250, mxHost: 'mx.example.test' },
    },
  ],
  ...overrides,
});
