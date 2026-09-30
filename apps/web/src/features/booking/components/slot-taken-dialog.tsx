import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@scheduler/ui';

import type { IanaZone } from '../../../lib/time.ts';
import type { NextSlot } from '../api/bookings.ts';
import { describeWhen } from '../lib/when.ts';

interface SlotTakenDialogProps {
  open: boolean;
  slots: readonly NextSlot[];
  zone: IanaZone;
  hour12: boolean;
  locale: string;
  pending: boolean;
  onPick: (slot: NextSlot) => void;
  onClose: () => void;
}

/** The 409 SLOT_TAKEN answer: someone booked first; one click books a nearby time instead. */
export function SlotTakenDialog({
  open,
  slots,
  zone,
  hour12,
  locale,
  pending,
  onPick,
  onClose,
}: SlotTakenDialogProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>That time was just booked</DialogTitle>
          <DialogDescription>
            {slots.length > 0
              ? 'Someone else booked it a moment ago. These times are still free:'
              : 'Someone else booked it a moment ago. Pick another time.'}
          </DialogDescription>
        </DialogHeader>
        {slots.length > 0 && (
          <ul className="space-y-2">
            {slots.map((slot) => {
              const when = describeWhen(slot.startUtc, slot.endUtc, zone, hour12, locale);
              return (
                <li key={slot.startUtc}>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full justify-between"
                    disabled={pending}
                    onClick={() => {
                      onPick(slot);
                    }}
                  >
                    <span>{when.day}</span>
                    <span>{when.time}</span>
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Pick another time
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
