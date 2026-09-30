import { useQuery } from '@tanstack/react-query';
import { LinkIcon } from 'lucide-react';
import { useParams } from 'react-router-dom';

import { Card, CardContent, Skeleton } from '@scheduler/ui';

import { manageQuery } from '../../features/manage/api.ts';
import { ManageBooking } from '../../features/manage/components/manage-view.tsx';
import { ApiError } from '../../lib/api-client.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

import { LoadError } from './load-error.tsx';

function InvalidLink() {
  return (
    <Card className="mx-auto max-w-xl shadow-lg">
      <CardContent className="space-y-3 p-6 text-center">
        <LinkIcon className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
        <h1 className="text-xl font-semibold">This link is not valid</h1>
        <p className="text-muted-foreground">
          It may be mistyped or replaced by a newer one. The latest email about your booking has the
          current link.
        </p>
      </CardContent>
    </Card>
  );
}

/** `/manage/:token`: the invitee's private link. The token never leaves in a Referer. */
export function ManageRoute() {
  const { token = '' } = useParams<{ token: string }>();
  const { data, error, isPending, refetch } = useQuery(manageQuery(token));
  useDocumentTitle('Manage your booking');

  const meta = <meta name="referrer" content="no-referrer" />;
  if (error instanceof ApiError && error.status === 404) {
    return (
      <>
        {meta}
        <InvalidLink />
      </>
    );
  }
  if (error) {
    return (
      <>
        {meta}
        <LoadError
          onRetry={() => {
            void refetch();
          }}
        />
      </>
    );
  }
  return (
    <>
      {meta}
      {isPending ? (
        <Skeleton className="h-80 w-full" />
      ) : (
        <ManageBooking token={token} view={data} />
      )}
    </>
  );
}
