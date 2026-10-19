import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { Announcements, DragEndEvent } from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import type { EventTypeView } from '@scheduler/shared';

import { EventTypeCard } from './event-type-card.tsx';
import type { EventTypeCardProps } from './event-type-card.tsx';

type Actions = Pick<
  EventTypeCardProps,
  'onToggle' | 'onDuplicate' | 'onDelete' | 'onCreateLink' | 'onShareTimes' | 'onShareEmbed'
>;

interface EventTypeListProps {
  eventTypes: EventTypeView[];
  onReorder: (ids: string[]) => void;
  actionsFor: (eventType: EventTypeView) => Actions;
}

function SortableCard({
  eventType,
  index,
  actions,
}: {
  eventType: EventTypeView;
  index: number;
  actions: Actions;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: eventType.id });
  return (
    <li
      ref={setNodeRef}
      data-sortable-index={index}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={isDragging ? 'relative z-10' : undefined}
    >
      <EventTypeCard
        eventType={eventType}
        handleProps={{ ...attributes, ...listeners, ref: setActivatorNodeRef }}
        {...actions}
      />
    </li>
  );
}

/** Sortable with a pointer (drag the handle) or the keyboard (Space, arrows, Space). */
export function EventTypeList({ eventTypes, onReorder, actionsFor }: EventTypeListProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const titleOf = (id: string | number) =>
    eventTypes.find((eventType) => eventType.id === id)?.title ?? 'item';
  const positionOf = (id: string | number) =>
    eventTypes.findIndex((eventType) => eventType.id === id) + 1;
  const count = String(eventTypes.length);

  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      `Picked up ${titleOf(active.id)}, position ${String(positionOf(active.id))} of ${count}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${titleOf(active.id)} is now at position ${String(positionOf(over.id))} of ${count}.`
        : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? `Dropped ${titleOf(active.id)} at position ${String(positionOf(over.id))} of ${count}.`
        : `Dropped ${titleOf(active.id)}.`,
    onDragCancel: ({ active }) => `Moving ${titleOf(active.id)} was cancelled.`,
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null || active.id === over.id) return;
    const ids = eventTypes.map((eventType) => eventType.id);
    onReorder(arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            'To reorder, press Space to pick up, use the arrow keys to move, Space to drop, Escape to cancel.',
        },
      }}
    >
      <SortableContext
        items={eventTypes.map((eventType) => eventType.id)}
        strategy={verticalListSortingStrategy}
      >
        <ul aria-label="Event types" className="space-y-3">
          {eventTypes.map((eventType, index) => (
            <SortableCard
              key={eventType.id}
              eventType={eventType}
              index={index}
              actions={actionsFor(eventType)}
            />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}
