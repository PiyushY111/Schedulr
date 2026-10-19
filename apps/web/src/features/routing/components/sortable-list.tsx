import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import type * as React from 'react';

import { Button } from '@scheduler/ui';

interface Item {
  id: string;
  /** Named in the handles: "Move Topic up". */
  name: string;
}

interface SortableListProps<T extends Item> {
  label: string;
  items: readonly T[];
  onMove: (from: number, to: number) => void;
  render: (item: T, index: number) => React.ReactNode;
  disabled?: boolean;
}

function Row({
  id,
  name,
  index,
  count,
  onMove,
  disabled,
  children,
}: Item & {
  index: number;
  count: number;
  onMove: (from: number, to: number) => void;
  disabled: boolean;
  children: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition } =
    useSortable({ id, disabled });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className="flex items-start gap-2 rounded-lg border bg-background p-3"
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        aria-label={`Drag to reorder ${name}`}
        className="mt-1 cursor-grab rounded p-1 text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        disabled={disabled}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="min-w-0 flex-1">{children}</div>
      <div className="flex">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Move ${name} up`}
          disabled={disabled || index === 0}
          onClick={() => {
            onMove(index, index - 1);
          }}
        >
          <ArrowUp className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Move ${name} down`}
          disabled={disabled || index === count - 1}
          onClick={() => {
            onMove(index, index + 1);
          }}
        >
          <ArrowDown className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </li>
  );
}

/**
 * Phase 13 M4: a list reordered by drag (pointer or keyboard: Space, arrows, Space) or by the
 * Move up / Move down buttons — every move is reachable without a mouse.
 */
export function SortableList<T extends Item>({
  label,
  items,
  onMove,
  render,
  disabled = false,
}: SortableListProps<T>) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null || active.id === over.id) return;
    const ids = items.map((item) => item.id);
    onMove(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={items.map((item) => item.id)} strategy={verticalListSortingStrategy}>
        <ol aria-label={label} className="space-y-2">
          {items.map((item, index) => (
            <Row
              key={item.id}
              id={item.id}
              name={item.name}
              index={index}
              count={items.length}
              onMove={onMove}
              disabled={disabled}
            >
              {render(item, index)}
            </Row>
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  );
}
