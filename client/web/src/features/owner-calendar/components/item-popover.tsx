import { Trash2 } from 'lucide-react';
import * as React from 'react';

import type { CalendarBlockItem, CalendarBusyItem } from '@scheduler/shared';
import { Button, Popover, PopoverAnchor, PopoverContent } from '@scheduler/ui';

import { itemLabel } from '../lib/labels.ts';
import type { DisplayFormat } from '../lib/labels.ts';

interface ItemPopoverProps {
  /** A busy item or a block, and the chip it was opened from; null while closed. */
  open: { item: CalendarBusyItem | CalendarBlockItem; anchor: HTMLElement } | null;
  format: DisplayFormat;
  onClose: () => void;
  onDeleteBlock: (externalEventId: string) => void;
  deleting: boolean;
}

/**
 * Details for Google busy time (no titles are stored: only that it blocks you), and the delete
 * action for a block.
 */
export function ItemPopover({ open, format, onClose, onDeleteBlock, deleting }: ItemPopoverProps) {
  // Radix measures the clicked element through a virtual ref.
  const anchor = React.useMemo(
    () => ({ current: open?.anchor ?? null }) as React.RefObject<HTMLElement>,
    [open],
  );
  if (open === null) return null;
  const { item } = open;
  return (
    <Popover
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent className="w-72 space-y-3" aria-label={itemLabel(item, format)}>
        <p className="text-sm font-medium">{itemLabel(item, format)}</p>
        {item.kind === 'busy' ? (
          <p className="text-sm text-muted-foreground">
            An event in your Google calendar. The calendar shows what blocks your booking page, so
            free, declined or ignored events are left out.
          </p>
        ) : (
          <Button
            type="button"
            variant="destructive"
            disabled={deleting}
            onClick={() => {
              onDeleteBlock(item.externalEventId);
            }}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            Delete block
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
