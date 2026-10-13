import { EmailNav } from '../../../features/email-log/components/email-nav.tsx';
import { SuppressionsView } from '../../../features/email-log/components/suppressions-view.tsx';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';

import { useDisplay } from './use-display.ts';

/** `/app/email/suppressions` (Phase 10 M6). */
export function EmailSuppressionsPage() {
  useDocumentTitle('Suppressions');
  const display = useDisplay();
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">Email</h2>
        <p className="text-muted-foreground">
          Addresses that bounced, complained or were blocked are not mailed again.
        </p>
      </div>
      <EmailNav />
      <SuppressionsView display={display} />
    </div>
  );
}
