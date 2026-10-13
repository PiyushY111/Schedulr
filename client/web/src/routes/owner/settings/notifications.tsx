import { TemplatesOverview } from '../../../features/notification-templates/components/templates-overview.tsx';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';

/** `/app/settings/notifications` (Phase 10): email wording; browser notifications come in M4. */
export function NotificationsSettings() {
  useDocumentTitle('Notifications');
  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">Notifications</h2>
        <p className="text-muted-foreground">What you and your invitees are told, and how.</p>
      </div>
      <TemplatesOverview />
    </div>
  );
}
