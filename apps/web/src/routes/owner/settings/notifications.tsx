import {
  BookingAlertsSection,
  DigestSection,
  EmailTrackingSection,
} from '../../../features/notification-preferences/components/notification-preferences.tsx';
import { TemplatesOverview } from '../../../features/notification-templates/components/templates-overview.tsx';
import { PushSettings } from '../../../features/push/components/push-settings.tsx';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';

/**
 * `/app/settings/notifications` (Phase 10): booking alerts and digests (M5), browser
 * notifications (M4), email wording (M2) and open/click tracking (M8).
 */
export function NotificationsSettings() {
  useDocumentTitle('Notifications');
  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">Notifications</h2>
        <p className="text-muted-foreground">What you and your invitees are told, and how.</p>
      </div>
      <BookingAlertsSection />
      <PushSettings />
      <DigestSection />
      <TemplatesOverview />
      <EmailTrackingSection />
    </div>
  );
}
