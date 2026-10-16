import { DomainPage } from '../../../features/email-domain/components/domain-page.tsx';
import { EmailNav } from '../../../features/email-log/components/email-nav.tsx';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';

import { useDisplay } from './use-display.ts';

/** `/app/email/domain` (Phase 10 M10): records, DKIM, MTA-STS, reputation, DMARC, warm-up. */
export function EmailDomainPage() {
  useDocumentTitle('Email domain');
  const display = useDisplay();
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">Email</h2>
        <p className="text-muted-foreground">
          The DNS, keys and reputation your emails are delivered with.
        </p>
      </div>
      <EmailNav />
      <DomainPage display={display} />
    </div>
  );
}
