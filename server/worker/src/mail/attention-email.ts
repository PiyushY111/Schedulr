import type { Logger } from 'pino';

import { bookingDedupeKey } from '@scheduler/email-engine';
import type { SendEmail, SendEmailInput } from '@scheduler/email-engine';

import type { EffectsView } from '../processors/booking-effects/repository';
import type { AttentionNotice } from '../processors/calendar-sync/booking-drift';

import { meetingOf } from './booking-email';

export interface AttentionEmailSettings {
  webUrl: string;
}

export interface AttentionNotifierDeps {
  load: (bookingId: string) => Promise<EffectsView | null>;
  sendEmail: SendEmail;
  settings: AttentionEmailSettings;
  logger: Pick<Logger, 'warn'>;
}

/** The owner's email about one flag; deduped per booking and reason, so it is sent once. */
export function attentionEmailInput(
  view: EffectsView,
  notice: AttentionNotice,
  settings: AttentionEmailSettings,
): SendEmailInput<'booking.needs-attention'> {
  const { googleStartUtc, googleEndUtc } = notice.detail;
  const moved =
    notice.reason !== 'GOOGLE_EVENT_DELETED' && googleStartUtc !== null && googleEndUtc !== null;
  return {
    template: 'booking.needs-attention',
    to: { email: view.hostEmail, name: view.hostName },
    category: 'TRANSACTIONAL',
    bookingId: view.id,
    dedupeKey: bookingDedupeKey.needsAttention(view.id, notice.reason),
    data: {
      ...meetingOf(view, true),
      bookingUrl: `${settings.webUrl}/app/bookings?booking=${view.uid}`,
      ...(moved ? { reason: 'moved', googleStartUtc, googleEndUtc } : { reason: 'deleted' }),
    },
  };
}

const ACTIVE = new Set<EffectsView['status']>(['PENDING', 'CONFIRMED']);

/**
 * Phase 9 M3 `notify` for booking drift. Best effort: the flag is already stored (the owner sees
 * the badge), so a failure to store the email is logged rather than failing the sync job.
 */
export function createAttentionNotifier(deps: AttentionNotifierDeps) {
  return async (notice: AttentionNotice): Promise<void> => {
    try {
      const view = await deps.load(notice.bookingId);
      if (view === null || !ACTIVE.has(view.status)) return;
      await deps.sendEmail(attentionEmailInput(view, notice, deps.settings));
    } catch (error) {
      deps.logger.warn(
        { err: error, bookingId: notice.bookingId, reason: notice.reason },
        'Could not queue the needs-attention email',
      );
    }
  };
}
