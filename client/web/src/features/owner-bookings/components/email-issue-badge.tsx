import { MailWarning } from 'lucide-react';

import type { BookingListItem } from '@scheduler/shared';
import { Badge } from '@scheduler/ui';

import { EMAIL_ISSUE_EXPLANATIONS, EMAIL_ISSUE_LABELS } from '../email-issue.ts';

/** Phase 7: a booking whose emails did not reach the invitee. Text, not colour alone, says so. */
export function EmailIssueBadge({ issue }: { issue: BookingListItem['emailIssue'] }) {
  if (issue === null) return null;
  return (
    <Badge variant="destructive" className="gap-1" title={EMAIL_ISSUE_EXPLANATIONS[issue.kind]}>
      <MailWarning className="h-3.5 w-3.5" aria-hidden="true" />
      {EMAIL_ISSUE_LABELS[issue.kind]}
    </Badge>
  );
}
