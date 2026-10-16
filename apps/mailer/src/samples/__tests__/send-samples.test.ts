import { describe, expect, it, vi } from 'vitest';

import {
  categoryOf,
  TEMPLATE_KEYS,
  templateRenderer,
  verifyUnsubscribeToken,
} from '@scheduler/email-engine';
import type { SendEmail, SendEmailInput, TemplateKey } from '@scheduler/email-engine';

import { sampleIcs, sendSamples } from '../send-samples';

const SECRET = 'u'.repeat(32);
const NOW = Date.UTC(2026, 9, 4, 10);

const fakeSendEmail = () => {
  const sent: SendEmailInput<TemplateKey>[] = [];
  const sendEmail = vi.fn((input: SendEmailInput<TemplateKey>) => {
    sent.push(input);
    return Promise.resolve({
      messageId: `m${String(sent.length)}`,
      status: 'QUEUED' as const,
      deduped: false,
    });
  }) as unknown as SendEmail;
  return { sendEmail, sent };
};

const run = (sendEmail: SendEmail) =>
  sendSamples({
    sendEmail,
    to: 'tester@gmail.com',
    runId: 'run1',
    now: NOW,
    fromEmail: 'notifications@example.com',
    unsubscribeSecret: SECRET,
  });

describe('sendSamples', () => {
  it('queues every sendable template once, to the given address, with run-unique dedupe keys', async () => {
    const { sendEmail, sent } = fakeSendEmail();

    const results = await run(sendEmail);

    const sendable = TEMPLATE_KEYS.filter((key) => categoryOf(key) !== null);
    expect(sent.map((input) => input.template).sort()).toEqual([...sendable].sort());
    expect(sent.every((input) => input.to.email === 'tester@gmail.com')).toBe(true);
    expect(new Set(sent.map((input) => input.dedupeKey)).size).toBe(sent.length);
    expect(sent.every((input) => input.dedupeKey?.startsWith('samples:run1:'))).toBe(true);
    expect(results).toHaveLength(sent.length);
  });

  it('sends data every template accepts, with booking times in the future', async () => {
    const { sendEmail, sent } = fakeSendEmail();

    await run(sendEmail);

    for (const input of sent) {
      // render() validates the data with the template's schema (TemplateDataError otherwise).
      const rendered = await templateRenderer.render(input.template, input.data);
      expect(rendered.subject.length).toBeGreaterThan(0);
    }
    const booking = sent.find((input) => input.template === 'booking.confirmed.invitee');
    expect((booking?.data as { startUtc: string }).startUtc).toBe('2026-10-06T10:00:00Z');
  });

  it('attaches invites to booking mail: REQUEST for confirm/reschedule, CANCEL for cancel', async () => {
    const { sendEmail, sent } = fakeSendEmail();

    await run(sendEmail);

    const methodOf = (key: string) =>
      sent.find((input) => input.template === key)?.calendar?.method;
    expect(methodOf('booking.confirmed.invitee')).toBe('REQUEST');
    expect(methodOf('booking.rescheduled')).toBe('REQUEST');
    expect(methodOf('booking.cancelled')).toBe('CANCEL');
    expect(methodOf('account.verify-email')).toBeUndefined();
  });

  it('gives the reminder a genuine unsubscribe token (List-Unsubscribe one-click)', async () => {
    const { sendEmail, sent } = fakeSendEmail();

    await run(sendEmail);

    const reminder = sent.find((input) => input.template === 'booking.reminder');
    expect(verifyUnsubscribeToken(reminder?.unsubscribeToken ?? '', SECRET)).toMatchObject({
      email: 'tester@gmail.com',
      scope: 'REMINDER',
    });
  });
});

describe('sampleIcs', () => {
  it('is one VEVENT whose METHOD, STATUS and SEQUENCE follow the update', () => {
    const base = {
      uid: 'sample-run1@example.com',
      startMs: NOW,
      endMs: NOW + 1_800_000,
      nowMs: NOW,
      organizer: 'notifications@example.com',
      attendee: 'tester@gmail.com',
      summary: 'Intro',
    };

    const request = sampleIcs({ ...base, method: 'REQUEST', sequence: 0 });
    const cancel = sampleIcs({ ...base, method: 'CANCEL', sequence: 2 });

    expect(request).toContain('METHOD:REQUEST\r\n');
    expect(request).toContain('DTSTART:20261004T100000Z\r\n');
    expect(request).toContain('STATUS:CONFIRMED\r\n');
    expect(cancel).toContain('METHOD:CANCEL\r\n');
    expect(cancel).toContain('STATUS:CANCELLED\r\n');
    expect(cancel).toContain('SEQUENCE:2\r\n');
  });
});
