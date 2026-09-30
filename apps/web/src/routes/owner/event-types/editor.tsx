import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';

import { Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { meQueryOptions } from '../../../features/auth/api.ts';
import { schedulesQueryOptions } from '../../../features/availability/api/schedules.ts';
import { eventTypeQueryOptions } from '../../../features/event-types/api/event-types.ts';
import { CopyLinkButton } from '../../../features/event-types/components/copy-link-button.tsx';
import { EventEditor } from '../../../features/event-types/editor/event-editor.tsx';
import { integrationsQueryOptions } from '../../../features/integrations/api.ts';
import { ApiError } from '../../../lib/api-client.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';

export function EventTypeEditorPage() {
  const { id = '' } = useParams();
  const eventType = useQuery(eventTypeQueryOptions(id));
  const schedules = useQuery(schedulesQueryOptions);
  // Only decides whether Google Meet can be added; the editor works without it.
  const integrations = useQuery(integrationsQueryOptions);
  const { data: me } = useQuery(meQueryOptions);

  const back = (
    <Link
      to="/app/event-types"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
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
      <div className="space-y-4" aria-busy="true" aria-label="Loading event type">
        {back}
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold tracking-tight">{eventType.data.title}</h1>
        <CopyLinkButton url={eventType.data.bookingUrl} title={eventType.data.title} />
      </div>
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
