import { useQuery } from '@tanstack/react-query';
import { CalendarPlus, Plus } from 'lucide-react';
import * as React from 'react';

import type { EventTypeView } from '@scheduler/shared';
import { Button, Skeleton, toast } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { EmptyState, PageHeader } from '../../../components/page-header.tsx';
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
import { ShareEmbedPanel } from '../../../features/share/components/share-embed-panel.tsx';
import { QuickShareDialog } from '../../../features/share-snippets/components/quick-share-dialog.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';

function NoEventTypes({ onCreate }: { onCreate: () => void }) {
  return (
    <EmptyState
      icon={<CalendarPlus />}
      title="Create your first event type"
      action={
        <Button onClick={onCreate}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          New event type
        </Button>
      }
    >
      An event type is a kind of meeting people can book, like a 30-minute intro call.
    </EmptyState>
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
  const [embedFor, setEmbedFor] = React.useState<EventTypeView | undefined>();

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
    onShareEmbed: () => {
      setEmbedFor(eventType);
    },
  });

  const items = list.data ?? [];
  return (
    <div>
      <PageHeader
        title="Event types"
        description="The kinds of meetings people can book with you. Drag to change their order on your page."
        actions={
          items.length > 0 ? (
            <Button
              onClick={() => {
                setCreating(true);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              New event type
            </Button>
          ) : undefined
        }
      />
      {list.isPending ? (
        <div className="space-y-3" aria-busy="true" role="status" aria-label="Loading event types">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      ) : list.isError ? (
        <FormAlert message={formErrorMessage(list.error)} />
      ) : items.length === 0 ? (
        <NoEventTypes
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
      <ShareEmbedPanel
        key={`embed-${embedFor?.id ?? 'none'}`}
        target={embedFor}
        open={embedFor !== undefined}
        onOpenChange={(open) => {
          if (!open) setEmbedFor(undefined);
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
