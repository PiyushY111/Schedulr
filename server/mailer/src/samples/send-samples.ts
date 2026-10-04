import {
  categoryOf,
  createUnsubscribeToken,
  TEMPLATE_KEYS,
  templateFixtures,
} from '@scheduler/email-engine';
import type {
  EmailStatus,
  SendEmail,
  SendEmailInput,
  TemplateData,
  TemplateKey,
} from '@scheduler/email-engine';
import { toIsoUtc } from '@scheduler/scheduling/time';

/**
 * `cli send-samples --to <address>` (Phase 7 M9): queues every template, booking invites
 * included, to one real inbox so headers, folder and rendering can be checked per provider.
 * Messages go through sendEmail() like production mail; the running mailer delivers them.
 */

export interface SampleResult {
  template: TemplateKey;
  messageId: string;
  status: EmailStatus;
}

export interface SendSamplesInput {
  sendEmail: SendEmail;
  to: string;
  /** Makes dedupe keys and calendar UIDs unique per run. */
  runId: string;
  now: number;
  fromEmail: string;
  unsubscribeSecret: string;
}

export interface SampleIcsInput {
  method: 'REQUEST' | 'CANCEL';
  uid: string;
  sequence: number;
  startMs: number;
  endMs: number;
  nowMs: number;
  organizer: string;
  attendee: string;
  summary: string;
}

const HOUR_MS = 3_600_000;
const MEETING_MS = HOUR_MS / 2;
/** Samples are about two days out, so the invite shows as an upcoming event. */
const LEAD_MS = 48 * HOUR_MS;
/** The token's owner does not exist: a click suppresses reminders from nobody. */
const SAMPLE_OWNER_ID = '00000000-0000-0000-0000-000000000000';

/** iCalendar UTC DATE-TIME: 20261006T043000Z. */
const icsTime = (ms: number) => toIsoUtc(ms).replace(/[-:]/g, '');

export function sampleIcs(input: SampleIcsInput): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Scheduler//Deliverability samples//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${input.method}`,
    'BEGIN:VEVENT',
    `UID:${input.uid}`,
    `SEQUENCE:${String(input.sequence)}`,
    `DTSTAMP:${icsTime(input.nowMs)}`,
    `DTSTART:${icsTime(input.startMs)}`,
    `DTEND:${icsTime(input.endMs)}`,
    `SUMMARY:${input.summary}`,
    `ORGANIZER;CN=Scheduler:mailto:${input.organizer}`,
    `ATTENDEE;CN=Tester;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${input.attendee}`,
    `STATUS:${input.method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

/** confirm → reschedule → cancel share one UID, so the cancel removes the event it created. */
const INVITES: Partial<
  Record<TemplateKey, { method: 'REQUEST' | 'CANCEL'; sequence: number; uid: string }>
> = {
  'booking.confirmed.invitee': { method: 'REQUEST', sequence: 0, uid: 'invitee' },
  'booking.rescheduled': { method: 'REQUEST', sequence: 1, uid: 'invitee' },
  'booking.cancelled': { method: 'CANCEL', sequence: 2, uid: 'invitee' },
  'booking.confirmed.owner': { method: 'REQUEST', sequence: 0, uid: 'owner' },
};

export async function sendSamples(input: SendSamplesInput): Promise<SampleResult[]> {
  const startMs = Math.ceil((input.now + LEAD_MS) / HOUR_MS) * HOUR_MS;
  const endMs = startMs + MEETING_MS;
  const fromDomain = input.fromEmail.slice(input.fromEmail.lastIndexOf('@') + 1);

  function sampleFor<K extends TemplateKey>(key: K): SendEmailInput<K> {
    const category = categoryOf(key);
    if (category === null) throw new Error(`${key} has no category`);
    const meeting = key.startsWith('booking.')
      ? { startUtc: toIsoUtc(startMs), endUtc: toIsoUtc(endMs) }
      : {};
    const invite = INVITES[key];
    const fixture = templateFixtures[key];
    return {
      template: key,
      to: { email: input.to, name: 'Deliverability test' },
      data: { ...fixture, ...meeting } as TemplateData<K>,
      category,
      dedupeKey: `samples:${input.runId}:${key}`,
      ...(invite === undefined
        ? {}
        : {
            calendar: {
              method: invite.method,
              ics: sampleIcs({
                ...invite,
                uid: `sample-${input.runId}-${invite.uid}@${fromDomain}`,
                startMs,
                endMs,
                nowMs: input.now,
                organizer: input.fromEmail,
                attendee: input.to,
                summary: 'Deliverability sample: 30-minute intro',
              }),
            },
          }),
      ...(category === 'REMINDER'
        ? {
            unsubscribeToken: createUnsubscribeToken(
              { email: input.to, scope: 'REMINDER', ownerId: SAMPLE_OWNER_ID },
              input.unsubscribeSecret,
            ),
          }
        : {}),
    };
  }

  const results: SampleResult[] = [];
  // One at a time, in registry order: confirm, reschedule, cancel are queued in that order.
  for (const key of TEMPLATE_KEYS) {
    if (categoryOf(key) === null) continue;
    const { messageId, status } = await input.sendEmail(sampleFor(key));
    results.push({ template: key, messageId, status });
  }
  return results;
}
