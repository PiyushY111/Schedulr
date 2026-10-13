import type { PreviewFacts } from '@scheduler/email-engine/customization';
import { fromDbInstant, toIsoUtc } from '@scheduler/scheduling';
import { resolveLocation } from '@scheduler/shared';
import type { NotificationAudience } from '@scheduler/shared';

import { snapshotOf } from '../bookings/booking.repository';

import type {
  PreviewBookingRepository,
  PreviewBookingRow,
} from './notification-template.repository';
import type { PreviewBookingSource } from './notification-templates.service';

const isWebLink = (href: string | null) => href !== null && /^https?:\/\//.test(href);

const answerText = (value: unknown) => (Array.isArray(value) ? value.join(', ') : String(value));

/** A stored booking as the reader of `audience` would see it in an email. */
export function previewFactsOf(
  row: PreviewBookingRow,
  audience: NotificationAudience,
  webUrl: string,
): PreviewFacts {
  const forOwner = audience === 'OWNER';
  const invitee = row.attendees.find((attendee) => !attendee.isGuest) ?? row.attendees[0];
  const snapshot = snapshotOf(row.location);
  const where = resolveLocation(
    snapshot.location,
    { inviteePhone: snapshot.inviteePhone, hostName: row.host.name, meetingUrl: row.meetingUrl },
    forOwner ? 'host' : 'invitee',
  );
  return {
    inviteeName: invitee?.name ?? 'Invitee',
    inviteeEmail: invitee?.email ?? '',
    hostName: row.host.name,
    eventTitle: row.title,
    startUtc: toIsoUtc(fromDbInstant(row.startUtc)),
    endUtc: toIsoUtc(fromDbInstant(row.endUtc)),
    recipientTimeZone: forOwner ? row.host.timeZone : row.inviteeTimeZone,
    timeFormat: forOwner ? row.host.timeFormat : 'H24',
    location:
      where.kind === 'none'
        ? null
        : { text: where.text, url: isWebLink(where.href) ? where.href : null },
    // Manage tokens are stored hashed: the preview links to a stand-in page.
    manageUrl: forOwner ? `${webUrl}/app/bookings?booking=${row.uid}` : `${webUrl}/manage/preview`,
    rebookUrl: `${webUrl}/${row.host.username}/${row.eventType.slug}`,
    cancelReason: row.cancelReason,
    previous:
      row.rescheduledFrom === null
        ? null
        : {
            startUtc: toIsoUtc(fromDbInstant(row.rescheduledFrom.startUtc)),
            endUtc: toIsoUtc(fromDbInstant(row.rescheduledFrom.endUtc)),
          },
    answers: row.answers.map((answer) => ({
      label: answer.labelSnapshot,
      value: answerText(answer.value),
    })),
  };
}

export function createPreviewBookingSource(
  repository: PreviewBookingRepository,
  webUrl: string,
): PreviewBookingSource {
  return {
    async previewFacts(ownerId, uid, audience) {
      const row = await repository.bookingForPreview(ownerId, uid);
      return row === null ? null : previewFactsOf(row, audience, webUrl);
    },
  };
}
