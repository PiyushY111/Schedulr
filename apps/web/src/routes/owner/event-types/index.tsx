import { useQuery } from '@tanstack/react-query';
import { CalendarPlus, Plus } from 'lucide-react';
import * as React from 'react';

import type { EventTypeView } from '@scheduler/shared';
import { Button, Skeleton, toast } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import {
  eventTypesQueryOptions,
  useDeleteEventType,
  useDuplicateEventType,
  useReorderEventTypes,
  useSetEventTypeActive,
} from '../../../features/event-types/api/event-types.ts';
import { CreateEventDialog } from '../../../features/event-types/components/create-event-dialog.tsx';
import { DeleteEventDialog } from '../../../features/event-types/components/delete-event-dialog.tsx';
import { EventTypeList } from '../../../features/event-types/components/event-type-list.tsx';
import { CreateLinkDialog } from '../../../features/links/components/create-link-dialog.tsx';
import { QuickShareDialog } from '../../../features/share-snippets/components/quick-share-dialog.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-10 text-center">
      <CalendarPlus className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
      <p className="font-medium">Create your first event type</p>
      <p className="text-sm text-muted-foreground">
        An event type is a bookable link, like a 30-minute call.
      </p>
      <Button onClick={onCreate}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        New event type
      </Button>
    </div>
  );
}

export function EventTypesPage() {
  const list = useQuery(eventTypesQueryOptions);
  const setActive = useSetEventTypeActive();
  const duplicate = useDuplicateEventType();
  const remove = useDeleteEventType();
  const reorder = useReorderEventTypes();
  const [creating, setCreating] = React.useState(false);
  const [deleting, setDeleting] = React.useState<EventTypeView | undefined>();
  const [linkFor, setLinkFor] = React.useState<string | undefined>();
  const [shareFor, setShareFor] = React.useState<string | undefined>();

  const actionsFor = (eventType: EventTypeView) => ({
    onToggle: (active: boolean) => {
      setActive.mutate(
        { id: eventType.id, active },
        { onError: () => toast.error(`Could not update ${eventType.title}. Please try again.`) },
      );
    },
    onDuplicate: () => {
      duplicate.mutate(eventType.id, {
        onSuccess: () => toast.success(`Duplicated ${eventType.title}`),
        onError: (error) => toast.error(formErrorMessage(error)),
      });
    },
    onDelete: () => {
      setDeleting(eventType);
    },
    onCreateLink: () => {
      setLinkFor(eventType.id);
    },
    onShareTimes: () => {
      setShareFor(eventType.id);
    },
  });

  const items = list.data ?? [];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Event types</h1>
          <p className="text-muted-foreground">The links people use to book time with you.</p>
        </div>
        {items.length > 0 && (
          <Button
            onClick={() => {
              setCreating(true);
            }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New event type
          </Button>
        )}
      </div>
      {list.isPending ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading event types">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : list.isError ? (
        <FormAlert message={formErrorMessage(list.error)} />
      ) : items.length === 0 ? (
        <EmptyState
          onCreate={() => {
            setCreating(true);
          }}
        />
      ) : (
        <EventTypeList
          eventTypes={items}
          actionsFor={actionsFor}
          onReorder={(ids) => {
            reorder.mutate(ids, {
              onError: () => toast.error('Could not save the new order. Please try again.'),
            });
          }}
        />
      )}
      <CreateEventDialog open={creating} onOpenChange={setCreating} />
      <CreateLinkDialog
        key={linkFor ?? 'none'}
        open={linkFor !== undefined}
        eventTypeId={linkFor}
        onOpenChange={(open) => {
          if (!open) setLinkFor(undefined);
        }}
      />
      <QuickShareDialog
        key={`share-${shareFor ?? 'none'}`}
        open={shareFor !== undefined}
        eventTypeId={shareFor}
        onOpenChange={(open) => {
          if (!open) setShareFor(undefined);
        }}
      />
      <DeleteEventDialog
        title={deleting?.title}
        onOpenChange={(open) => {
          if (!open) setDeleting(undefined);
        }}
        onConfirm={() => {
          if (deleting === undefined) return;
          const target = deleting;
          remove.mutate(target.id, {
            onError: () => toast.error(`Could not delete ${target.title}. Please try again.`),
          });
          setDeleting(undefined);
        }}
      />
    </div>
  );
}
