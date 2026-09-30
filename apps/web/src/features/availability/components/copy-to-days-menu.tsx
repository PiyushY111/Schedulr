import { Copy } from 'lucide-react';
import * as React from 'react';

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@scheduler/ui';

import { WEEKDAYS } from '../lib/rules-form.ts';

interface CopyToDaysMenuProps {
  weekday: number;
  dayName: string;
  nameOf: (weekday: number) => string;
  onCopy: (targets: number[]) => void;
}

const WORKDAYS = [1, 2, 3, 4, 5];

/** Copy this day's hours to all days, the weekdays, or chosen days. */
export function CopyToDaysMenu({ weekday, dayName, nameOf, onCopy }: CopyToDaysMenuProps) {
  const [choosing, setChoosing] = React.useState(false);
  const [chosen, setChosen] = React.useState<number[]>([]);
  const others = (days: readonly number[]) => days.filter((day) => day !== weekday);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Copy ${dayName} to other days`}
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onSelect={() => {
              onCopy(others(WEEKDAYS));
            }}
          >
            All days
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              onCopy(others(WORKDAYS));
            }}
          >
            Weekdays
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              setChosen([]);
              setChoosing(true);
            }}
          >
            Choose days…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Copy {dayName} to…</DialogTitle>
            <DialogDescription>The chosen days get the same hours.</DialogDescription>
          </DialogHeader>
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="sr-only">Days</legend>
            {others(WEEKDAYS).map((day) => (
              <label key={day} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={chosen.includes(day)}
                  onChange={(event) => {
                    setChosen((current) =>
                      event.target.checked
                        ? [...current, day]
                        : current.filter((value) => value !== day),
                    );
                  }}
                />
                {nameOf(day)}
              </label>
            ))}
          </fieldset>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setChoosing(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={chosen.length === 0}
              onClick={() => {
                setChoosing(false);
                onCopy(chosen);
              }}
            >
              Copy
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
