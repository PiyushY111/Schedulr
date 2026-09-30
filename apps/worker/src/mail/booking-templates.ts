import type { BookingEmailAudience, BookingEmailKind } from '@scheduler/jobs';
import {
  formatDayHeading,
  formatSlotTime,
  localDateOf,
  parseZone,
  toIsoUtc,
} from '@scheduler/scheduling';
import type { EpochMs } from '@scheduler/scheduling';

import type { RenderedEmail } from './auth-templates';

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);

export interface BookingEmailData {
  kind: BookingEmailKind;
  audience: BookingEmailAudience;
  title: string;
  hostName: string;
  inviteeName: string;
  start: EpochMs;
  end: EpochMs;
  /** The reader's zone: the invitee's own for invitees and guests, the owner's for the owner. */
  timeZone: string;
  /** Where (resolved for the reader); `null` link when there is none. */
  location: { text: string; href: string | null };
  /** True when a Meet link was expected but is not ready: "the link will follow". */
  linkPending: boolean;
  manageUrl: string | null;
  cancelReason: string | null;
  answers: { label: string; value: string }[];
}

function when({
  start,
  end,
  timeZone,
}: Pick<BookingEmailData, 'start' | 'end' | 'timeZone'>): string {
  const zone = parseZone(timeZone);
  const day = formatDayHeading(localDateOf(start, zone), 'en-US');
  const time = (instant: EpochMs) => formatSlotTime(toIsoUtc(instant), zone, false);
  return `${day}, ${time(start)}–${time(end)} (${timeZone})`;
}

function subjectOf(data: BookingEmailData): string {
  const withWhom = data.audience === 'owner' ? data.inviteeName : data.hostName;
  switch (data.kind) {
    case 'confirmation':
      return data.audience === 'owner'
        ? `New booking: ${data.title} with ${withWhom}`
        : `Confirmed: ${data.title} with ${withWhom}`;
    case 'rescheduled':
      return `Rescheduled: ${data.title} with ${withWhom}`;
    case 'cancelled':
      return `Cancelled: ${data.title} with ${withWhom}`;
  }
}

function paragraphs(data: BookingEmailData): string[] {
  const lines = [data.title, `When: ${when(data)}`];
  if (data.kind !== 'cancelled') {
    lines.push(
      `Where: ${data.location.text}${data.location.href !== null && data.location.href !== data.location.text ? ` (${data.location.href})` : ''}`,
    );
    if (data.linkPending)
      lines.push('The video link will follow in a separate email or calendar update.');
  }
  if (data.kind === 'cancelled' && data.cancelReason) lines.push(`Reason: ${data.cancelReason}`);
  if (data.audience === 'owner') {
    lines.push(`Invitee: ${data.inviteeName}`);
    for (const answer of data.answers) lines.push(`${answer.label}: ${answer.value}`);
  }
  return lines;
}

/** Booking emails (Phase 6; Phase 10 adds editable templates). All invitee text is escaped. */
export function renderBookingEmail(data: BookingEmailData): RenderedEmail {
  const lines = paragraphs(data);
  const manage = data.manageUrl === null || data.kind === 'cancelled' ? null : data.manageUrl;
  const text = [...lines, ...(manage === null ? [] : ['', `Reschedule or cancel: ${manage}`])].join(
    '\n',
  );
  const html = [
    ...lines.map((line) => `<p>${escapeHtml(line)}</p>`),
    ...(manage === null ? [] : [`<p><a href="${escapeHtml(manage)}">Reschedule or cancel</a></p>`]),
  ].join('\n');
  return { subject: subjectOf(data), html, text };
}
