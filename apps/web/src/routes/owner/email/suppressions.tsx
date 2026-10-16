import { EmailHeader } from '../../../features/email-log/components/email-nav.tsx';
import { SuppressionsView } from '../../../features/email-log/components/suppressions-view.tsx';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';

import { useDisplay } from './use-display.ts';

/** `/app/email/suppressions` (Phase 10 M6). */
export function EmailSuppressionsPage() {
  useDocumentTitle('Suppressions');
  const display = useDisplay();
  return (
    <div>
      <EmailHeader description="Addresses that bounced, complained or were blocked are not mailed again." />
      <SuppressionsView display={display} />
    </div>
  );
}
