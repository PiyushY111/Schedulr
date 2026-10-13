import type { SendEmailInput, TemplateKey } from '@scheduler/email-engine';
import { createUnsubscribeToken } from '@scheduler/email-engine/unsubscribe';

import type { EffectsView } from '../processors/booking-effects/repository';

import { inviteeOf, meetingOf, senderOf } from './booking-email';
import type { ReminderEmailSettings } from './reminder-email';

/**
 * Phase 10 M3: the follow-up to the invitee after the meeting. Deduped by its job id. Optional
 * mail: like reminders it carries an unsubscribe link (REMINDER scope). Null without an invitee.
 */
export function followUpEmailInput(
  view: EffectsView,
  { jobId, feedbackUrl }: { jobId: string; feedbackUrl: string | null },
  settings: ReminderEmailSettings,
): SendEmailInput<TemplateKey> | null {
  const invitee = inviteeOf(view);
  if (invitee === undefined) return null;
  const unsubscribeToken = createUnsubscribeToken(
    { email: invitee.email, scope: 'REMINDER', ownerId: view.hostId },
    settings.unsubscribeSecret,
  );
  return {
    ...senderOf(view, false, settings.senderName),
    template: 'booking.follow-up',
    category: 'REMINDER',
    to: { email: invitee.email, name: invitee.name },
    bookingId: view.id,
    dedupeKey: jobId,
    unsubscribeToken,
    data: {
      ...meetingOf(view, false),
      ...(feedbackUrl === null ? {} : { feedbackUrl }),
      rebookUrl: `${settings.webUrl}/${view.hostUsername}/${view.eventSlug}`,
      unsubscribeUrl: `${settings.webUrl}/unsubscribe/${unsubscribeToken}`,
    },
  };
}
