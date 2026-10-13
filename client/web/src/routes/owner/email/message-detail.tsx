import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';

import { Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { messageQuery } from '../../../features/email-log/api.ts';
import { MessageView } from '../../../features/email-log/components/message-view.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';

import { useDisplay } from './use-display.ts';

/** `/app/email/messages/:id` (Phase 10 M6): one email's summary, timeline, content, headers. */
export function EmailMessageDetailPage() {
  useDocumentTitle('Email');
  const { id = '' } = useParams();
  const display = useDisplay();
  const message = useQuery(messageQuery(id));

  return (
    <div className="space-y-4">
      <Link
        to="/app/email/messages"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4" /> All emails
      </Link>
      {message.isError && <FormAlert message={formErrorMessage(message.error)} />}
      {message.data === undefined && !message.isError && (
        <Skeleton className="h-96 w-full" aria-label="Loading email" />
      )}
      {message.data !== undefined && <MessageView message={message.data} display={display} />}
    </div>
  );
}
