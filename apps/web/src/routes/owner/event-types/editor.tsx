import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Share2 } from 'lucide-react';
import * as React from 'react';
import { Link, useParams } from 'react-router-dom';

import { Button, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { PageHeader } from '../../../components/page-header.tsx';
import { meQueryOptions } from '../../../features/auth/api.ts';
import { schedulesQueryOptions } from '../../../features/availability/api/schedules.ts';
import { eventTypeQueryOptions } from '../../../features/event-types/api/event-types.ts';
import { CopyLinkButton } from '../../../features/event-types/components/copy-link-button.tsx';
import { EventEditor } from '../../../features/event-types/editor/event-editor.tsx';
import { integrationsQueryOptions } from '../../../features/integrations/api.ts';
import { ShareEmbedPanel } from '../../../features/share/components/share-embed-panel.tsx';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';

export function EventTypeEditorPage() {
  const { id = '' } = useParams();
  const eventType = useQuery(eventTypeQueryOptions(id));
  const schedules = useQuery(schedulesQueryOptions);
  // Only decides whether Google Meet can be added; the editor works without it.
  const integrations = useQuery(integrationsQueryOptions);
  const { data: me } = useQuery(meQueryOptions);
  const [sharing, setSharing] = React.useState(false);

  const back = (
    <Link
      to="/app/event-types"
      className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      Event types
    </Link>
  );

  if (eventType.isError || schedules.isError) {
    const error = eventType.error ?? schedules.error;
    return (
      <div className="space-y-4">
        {back}
        <FormAlert
          message={
            error instanceof ApiError && error.status === 404
              ? 'This event type does not exist.'
              : formErrorMessage(error)
          }
        />
      </div>
    );
  }
  const settings = eventType.data?.settings;
  if (eventType.data === undefined || settings === undefined || schedules.data === undefined) {
    return (
      <div className="space-y-4" aria-busy="true" role="status" aria-label="Loading event type">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-10 w-full max-w-xl" />
        <Skeleton className="h-80 w-full rounded-xl" />
      </div>
    );
  }
  return (
    <div>
      <PageHeader
        kicker={back}
        title={eventType.data.title}
        description="Changes apply to new bookings once you save."
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              className="min-h-11 sm:min-h-8"
              onClick={() => {
                setSharing(true);
              }}
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
              Share &amp; embed
            </Button>
            <CopyLinkButton url={eventType.data.bookingUrl} title={eventType.data.title} />
          </>
        }
      />
      <ShareEmbedPanel target={eventType.data} open={sharing} onOpenChange={setSharing} />
      <EventEditor
        key={eventType.data.id}
        eventType={eventType.data}
        settings={settings}
        schedules={schedules.data}
        username={me?.username ?? ''}
        meetReady={integrations.data?.meetReady ?? false}
      />
    </div>
  );
}
