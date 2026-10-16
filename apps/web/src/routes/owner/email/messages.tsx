import { useInfiniteQuery } from '@tanstack/react-query';
import { Mail } from 'lucide-react';

import { Button, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { EmptyState } from '../../../components/page-header.tsx';
import { messagesQuery } from '../../../features/email-log/api.ts';
import { EmailHeader } from '../../../features/email-log/components/email-nav.tsx';
import { MessageFilters } from '../../../features/email-log/components/message-filters.tsx';
import { MessageTable } from '../../../features/email-log/components/message-table.tsx';
import { TestSendDialog } from '../../../features/email-log/components/test-send-dialog.tsx';
import { useMessageParams } from '../../../features/email-log/use-message-params.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useDocumentTitle } from '../../../lib/use-document-title.ts';

import { useDisplay } from './use-display.ts';

/** `/app/email/messages` (Phase 10 M6): every email the system stored, newest first, filterable. */
export function EmailMessagesPage() {
  useDocumentTitle('Email');
  const display = useDisplay();
  const { raw, filters, set } = useMessageParams(display.zone);
  const list = useInfiniteQuery(messagesQuery(filters));
  const messages = list.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="space-y-6">
      <EmailHeader
        description="Everything sent, and what happened to it."
        actions={<TestSendDialog />}
      />
      <MessageFilters raw={raw} set={set} />
      {raw.bookingId !== '' && (
        <p className="text-sm text-muted-foreground">
          Showing one booking’s emails.{' '}
          <Button
            variant="link"
            className="h-auto p-0"
            onClick={() => {
              set({ bookingId: undefined });
            }}
          >
            Show all
          </Button>
        </p>
      )}
      {list.isError && <FormAlert message={formErrorMessage(list.error)} />}
      {list.data === undefined && !list.isError ? (
        <div role="status" aria-label="Loading emails">
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      ) : messages.length === 0 ? (
        <EmptyState icon={<Mail />} title="No emails match.">
          Clear a filter, or send a test email to check delivery.
        </EmptyState>
      ) : (
        <MessageTable messages={messages} display={display} />
      )}
      {list.hasNextPage && (
        <Button
          variant="outline"
          disabled={list.isFetchingNextPage}
          onClick={() => {
            void list.fetchNextPage();
          }}
        >
          Load more
        </Button>
      )}
    </div>
  );
}
