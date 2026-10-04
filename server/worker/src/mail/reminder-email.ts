import { describeLeadTime } from '@scheduler/email-engine';
import type { ReminderAudience, SendEmailInput, TemplateKey } from '@scheduler/email-engine';
import { createUnsubscribeToken } from '@scheduler/email-engine/unsubscribe';

import type { EffectsView } from '../processors/booking-effects/repository';

import { inviteeOf, meetingOf, senderOf } from './booking-email';

export interface ReminderEmailSettings {
  webUrl: string;
  senderName: string;
  /** EMAIL_UNSUBSCRIBE_SECRET. */
  unsubscribeSecret: string;
}

/**
 * One reminder email. Its dedupe key is the reminder job id (at most one email per booking,
 * audience, offset and start). It carries an unsubscribe capability for List-Unsubscribe and the
 * footer link; there is no manage link (only the token hashes are stored after booking).
 */
export function reminderEmailInput(
  view: EffectsView,
  { audience, offsetMin, jobId }: { audience: ReminderAudience; offsetMin: number; jobId: string },
  settings: ReminderEmailSettings,
): SendEmailInput<TemplateKey> | null {
  const forOwner = audience === 'owner';
  const invitee = inviteeOf(view);
  const to = forOwner ? view.hostEmail : invitee?.email;
  if (to === undefined) return null;
  const unsubscribeToken = createUnsubscribeToken(
    { email: to, scope: 'REMINDER', ownerId: view.hostId },
    settings.unsubscribeSecret,
  );
  const meeting = meetingOf(view, forOwner);
  const reminder = {
    relative: describeLeadTime(offsetMin),
    unsubscribeUrl: `${settings.webUrl}/unsubscribe/${unsubscribeToken}`,
  };
  return {
    ...senderOf(view, forOwner, settings.senderName),
    template: 'booking.reminder',
    category: 'REMINDER',
    to: { email: to, ...(forOwner ? { name: view.hostName } : { name: invitee?.name }) },
    bookingId: view.id,
    dedupeKey: jobId,
    unsubscribeToken,
    data: forOwner
      ? {
          ...meeting,
          ...reminder,
          audience: 'owner',
          bookingUrl: `${settings.webUrl}/app/bookings?booking=${view.uid}`,
          inviteeEmail: invitee?.email ?? to,
        }
      : { ...meeting, ...reminder, audience: 'invitee' },
  };
}
