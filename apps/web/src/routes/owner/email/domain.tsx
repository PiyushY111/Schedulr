import { DomainPage } from '../../../features/email-domain/components/domain-page.tsx';
import { EmailHeader } from '../../../features/email-log/components/email-nav.tsx';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';

import { useDisplay } from './use-display.ts';

/** `/app/email/domain` (Phase 10 M10): records, DKIM, MTA-STS, reputation, DMARC, warm-up. */
export function EmailDomainPage() {
  useDocumentTitle('Email domain');
  const display = useDisplay();
  return (
    <div>
      <EmailHeader description="The DNS, keys and reputation your emails are delivered with." />
      <DomainPage display={display} />
    </div>
  );
}
