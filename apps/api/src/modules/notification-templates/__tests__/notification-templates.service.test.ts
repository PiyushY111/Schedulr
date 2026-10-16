import { describe, expect, it, vi } from 'vitest';

import { NotFoundError, ValidationError } from '../../../lib/errors';
import type {
  NotificationTemplateRepository,
  TemplateRow,
} from '../notification-template.repository';
import { createNotificationTemplateService } from '../notification-templates.service';
import type { PreviewBookingSource } from '../notification-templates.service';

const OWNER = '11111111-1111-4111-8111-111111111111';
const EVENT = '22222222-2222-4222-8222-222222222222';
const UPDATED = new Date('2026-10-01T12:00:00.000Z');

const row = (overrides: Partial<TemplateRow> = {}): TemplateRow => ({
  id: 'tpl-1',
  trigger: 'BOOKING_CONFIRMED',
  audience: 'INVITEE',
  eventTypeId: null,
  subject: 'Hi {{ invitee.first_name }}',
  body: 'Booked: {{ event.title }}',
  updatedAt: UPDATED,
  ...overrides,
});

function stubTemplates(
  overrides: Partial<NotificationTemplateRepository> = {},
): NotificationTemplateRepository {
  return {
    listForOwner: vi.fn(() => Promise.resolve([])),
    save: vi.fn((_owner, slot, eventTypeId, content) =>
      Promise.resolve(row({ ...slot, eventTypeId, ...content })),
    ),
    remove: vi.fn(() => Promise.resolve(true)),
    lastFallbacks: vi.fn(() => Promise.resolve([])),
    eventQuestionLabels: vi.fn(() => Promise.resolve(['Company name'])),
    ...overrides,
  };
}

const noBookings: PreviewBookingSource = { previewFacts: vi.fn(() => Promise.resolve(null)) };

const setup = (templates = stubTemplates(), bookings = noBookings) => ({
  service: createNotificationTemplateService({
    templates,
    bookings,
    clock: { now: () => Date.UTC(2026, 9, 13) },
  }),
  templates,
  bookings,
});

const slot = { trigger: 'BOOKING_CONFIRMED', audience: 'INVITEE' } as const;

describe('NotificationTemplateService.overview', () => {
  it('lists every slot with its global override, event override count and last fallback', async () => {
    const { service } = setup(
      stubTemplates({
        listForOwner: vi.fn(() =>
          Promise.resolve([
            row(),
            row({ id: 'evt-a', eventTypeId: EVENT }),
            row({ id: 'evt-b', eventTypeId: '33333333-3333-4333-8333-333333333333' }),
          ]),
        ),
        lastFallbacks: vi.fn(() =>
          Promise.resolve([{ templateId: 'tpl-1', at: new Date('2026-10-10T08:00:00.000Z') }]),
        ),
      }),
    );

    const overview = await service.overview(OWNER, {});

    expect(overview.items).toHaveLength(10);
    expect(overview.items[0]).toEqual({
      ...slot,
      global: {
        id: 'tpl-1',
        ...slot,
        eventTypeId: null,
        subject: 'Hi {{ invitee.first_name }}',
        body: 'Booked: {{ event.title }}',
        updatedAt: UPDATED.toISOString(),
      },
      eventOverrides: 2,
      lastFallbackAt: '2026-10-10T08:00:00.000Z',
    });
    expect(overview.items[1]).toMatchObject({
      global: null,
      eventOverrides: 0,
      lastFallbackAt: null,
    });
    expect(overview.eventTemplates).toEqual([]);
  });

  it('includes one event’s own templates when asked, and 404s for an unknown event', async () => {
    const templates = stubTemplates({
      listForOwner: vi.fn(() => Promise.resolve([row({ id: 'evt-a', eventTypeId: EVENT })])),
    });
    const { service } = setup(templates);

    const overview = await service.overview(OWNER, { eventTypeId: EVENT });
    expect(overview.eventTemplates.map((template) => template.id)).toEqual(['evt-a']);

    vi.mocked(templates.eventQuestionLabels).mockResolvedValueOnce(null);
    await expect(service.overview(OWNER, { eventTypeId: EVENT })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe('NotificationTemplateService.save', () => {
  it('rejects unknown variables with positioned issues and saves nothing', async () => {
    const { service, templates } = setup();

    const error = await service
      .save(
        OWNER,
        { trigger: 'FOLLOW_UP', audience: 'INVITEE' },
        {},
        {
          subject: 'Hi',
          body: 'Why: {{ booking.cancel_reason }}',
        },
      )
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ValidationError);
    expect((error as ValidationError).details).toEqual({
      issues: [
        {
          field: 'body',
          code: 'unknown_variable',
          message: 'booking.cancel_reason is not available in this email',
          line: 1,
          column: 6,
        },
      ],
    });
    expect(templates.save).not.toHaveBeenCalled();
  });

  it('saves a valid global template exactly as written', async () => {
    const { service, templates } = setup();
    const content = { subject: 'Hello {{ invitee.name }}', body: 'Line one\r\nLine two' };

    const view = await service.save(OWNER, slot, {}, content);

    expect(templates.save).toHaveBeenCalledWith(OWNER, slot, null, content);
    expect(view).toMatchObject({ ...slot, eventTypeId: null, ...content });
  });

  it('checks answer keys against the event’s questions for an event template', async () => {
    const { service } = setup();

    await expect(
      service.save(
        OWNER,
        slot,
        { eventTypeId: EVENT },
        {
          subject: 's',
          body: '{{ booking.answers.company_name }}',
        },
      ),
    ).resolves.toMatchObject({ eventTypeId: EVENT });
    await expect(
      service.save(
        OWNER,
        slot,
        { eventTypeId: EVENT },
        {
          subject: 's',
          body: '{{ booking.answers.role }}',
        },
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('404s for an event type that is not the owner’s', async () => {
    const { service } = setup(
      stubTemplates({ eventQuestionLabels: vi.fn(() => Promise.resolve(null)) }),
    );

    await expect(
      service.save(OWNER, slot, { eventTypeId: EVENT }, { subject: 's', body: 'b' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('NotificationTemplateService.reset', () => {
  it('removes the override at that level only', async () => {
    const { service, templates } = setup();

    await service.reset(OWNER, slot, { eventTypeId: EVENT });

    expect(templates.remove).toHaveBeenCalledWith(OWNER, slot, EVENT);
  });
});

describe('NotificationTemplateService.preview', () => {
  const request = {
    ...slot,
    subject: 'Hi {{ invitee.first_name }}',
    body: 'For **{{ event.title }}**',
  };

  it('renders with sample values by default and never stores anything', async () => {
    const { service, templates } = setup();

    const preview = await service.preview(OWNER, request);

    expect(preview.rendered?.subject).toBe('Hi Ann');
    expect(preview.rendered?.html).toContain('For <strong>Intro call</strong>');
    expect(templates.save).not.toHaveBeenCalled();
  });

  it('uses a real booking of the owner when given', async () => {
    const bookings: PreviewBookingSource = {
      previewFacts: vi.fn(() =>
        Promise.resolve({
          inviteeName: 'Sam Lee',
          inviteeEmail: 'sam@example.test',
          hostName: 'Asha',
          eventTitle: 'Deep dive',
          startUtc: '2026-10-06T04:30:00Z',
          endUtc: '2026-10-06T05:00:00Z',
          recipientTimeZone: 'UTC',
          location: null,
          manageUrl: 'https://app.example.test/manage',
          rebookUrl: 'https://app.example.test/asha/deep-dive',
          cancelReason: null,
          previous: null,
          answers: [],
        }),
      ),
    };
    const { service } = setup(stubTemplates(), bookings);

    const preview = await service.preview(OWNER, { ...request, bookingUid: 'uid-1' });

    expect(bookings.previewFacts).toHaveBeenCalledWith(OWNER, 'uid-1', 'INVITEE');
    expect(preview.rendered?.subject).toBe('Hi Sam');
  });

  it('404s for a booking that is not the owner’s', async () => {
    const { service } = setup();

    await expect(
      service.preview(OWNER, { ...request, bookingUid: 'other' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('returns issues instead of a rendering for an invalid draft', async () => {
    const { service } = setup();

    const preview = await service.preview(OWNER, { ...request, body: '{{ nope }}' });

    expect(preview.rendered).toBeNull();
    expect(preview.issues[0]).toMatchObject({ code: 'unknown_variable' });
  });
});

describe('NotificationTemplateService.variables', () => {
  it('lists the trigger’s variables, with concrete answer keys for an event', async () => {
    const { service } = setup();

    const global = await service.variables(OWNER, 'BOOKING_CONFIRMED', {});
    const forEvent = await service.variables(OWNER, 'BOOKING_CONFIRMED', { eventTypeId: EVENT });

    expect(global.map((v) => v.name)).toContain('booking.answers.*');
    expect(forEvent.map((v) => v.name)).toContain('booking.answers.company_name');
    expect(forEvent.map((v) => v.name)).not.toContain('booking.answers.*');
  });
});

describe('NotificationTemplateService.defaults', () => {
  it('returns the built-in wording as editable source', () => {
    const { service } = setup();

    expect(service.defaults({ trigger: 'FOLLOW_UP', audience: 'INVITEE' })).toMatchObject({
      trigger: 'FOLLOW_UP',
      audience: 'INVITEE',
      subject: 'How was {{ event.title }}?',
    });
  });
});
