import { GripVertical, MoreHorizontal } from 'lucide-react';
import type * as React from 'react';
import { Link } from 'react-router-dom';

import type { EventTypeView } from '@scheduler/shared';
import {
  Badge,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Switch,
} from '@scheduler/ui';

import { formatDurations } from '../lib/format.ts';

import { CopyLinkButton } from './copy-link-button.tsx';

export interface EventTypeCardProps {
  eventType: EventTypeView;
  /** Props for the drag handle button (dnd-kit attributes and listeners). */
  handleProps: React.ButtonHTMLAttributes<HTMLButtonElement> & {
    ref?: React.Ref<HTMLButtonElement>;
  };
  onToggle: (active: boolean) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** Phase 11 M2: a link that books this event once. */
  onCreateLink: () => void;
  /** Phase 11 M6: 3–5 of this event's free times as one-click links for an email. */
  onShareTimes: () => void;
}

export function EventTypeCard({
  eventType,
  handleProps,
  onToggle,
  onDuplicate,
  onDelete,
  onCreateLink,
  onShareTimes,
}: EventTypeCardProps) {
  const { id, title, active, visibility, color, durations, bookingUrl } = eventType;
  return (
    <div
      className={cn(
        'flex flex-col gap-3 rounded-lg border bg-card p-4 shadow-xs sm:flex-row sm:items-center',
        !active && 'opacity-60',
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <button
          type="button"
          aria-label={`Reorder ${title}`}
          className="-ml-2 flex h-11 w-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          {...handleProps}
        >
          <GripVertical className="h-4 w-4" aria-hidden="true" />
        </button>
        <span
          className="mt-1 h-10 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
          aria-hidden="true"
        />
        <div className="min-w-0 space-y-1">
          <h2 className="truncate font-semibold">
            <Link to={`/app/event-types/${id}`} className="hover:underline focus-visible:underline">
              {title}
            </Link>
          </h2>
          <p className="text-sm text-muted-foreground">{formatDurations(durations)}</p>
          <div className="flex flex-wrap gap-1.5">
            {!active && <Badge variant="secondary">Off</Badge>}
            {visibility === 'SECRET' && <Badge variant="outline">Secret</Badge>}
          </div>
        </div>
      </div>
      <div className="flex items-center justify-end gap-2">
        <CopyLinkButton url={bookingUrl} title={title} />
        <Switch
          checked={active}
          aria-label={`${title} is ${active ? 'on' : 'off'}`}
          onCheckedChange={onToggle}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`More actions for ${title}`}
              className="h-11 w-11 sm:h-9 sm:w-9"
            >
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem asChild>
              <Link to={`/app/event-types/${id}`}>Edit</Link>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onDuplicate}>Duplicate</DropdownMenuItem>
            {active && (
              <DropdownMenuItem onSelect={onCreateLink}>Create single-use link</DropdownMenuItem>
            )}
            {active && (
              <DropdownMenuItem onSelect={onShareTimes}>Share times by email</DropdownMenuItem>
            )}
            <DropdownMenuItem asChild>
              <Link to={`/app/links?eventTypeId=${encodeURIComponent(id)}`}>Single-use links</Link>
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={onDelete}
              className="text-destructive focus:text-destructive"
            >
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
