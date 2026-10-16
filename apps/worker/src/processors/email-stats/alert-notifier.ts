import type { SendEmail } from '@scheduler/email-engine';
import type { PushSendPayload } from '@scheduler/jobs';
import { describeAlert } from '@scheduler/shared';

import type { AlertToNotify } from './email-stats';

export interface AlertNotifierDeps {
  owners: () => Promise<{ id: string; email: string; name: string }[]>;
  sendEmail: SendEmail;
  enqueuePush: (payload: PushSendPayload) => Promise<unknown>;
  /** VAPID keys are set (decision D5: push first, email as the fallback channel). */
  pushEnabled: boolean;
  webUrl: string;
}

/**
 * Phase 10 M7 (D5): an alert reaches every owner by browser push and by email. The email is
 * ALERT mail (never held back by warm-up) and is sent once per alert and severity.
 */
export function createAlertNotifier(deps: AlertNotifierDeps) {
  return async (alert: AlertToNotify): Promise<void> => {
    const { title, summary } = describeAlert(alert.key, alert.detail);
    for (const owner of await deps.owners()) {
      if (deps.pushEnabled) {
        await deps.enqueuePush({
          userId: owner.id,
          kind: 'alert',
          alert: { key: alert.key, title, body: summary },
        });
      }
      await deps.sendEmail({
        template: 'alert.delivery',
        category: 'ALERT',
        to: { email: owner.email, name: owner.name },
        dedupeKey: `alert:${alert.id}:${alert.severity}`,
        data: { title, summary, severity: alert.severity, overviewUrl: `${deps.webUrl}/app/email` },
      });
    }
  };
}
