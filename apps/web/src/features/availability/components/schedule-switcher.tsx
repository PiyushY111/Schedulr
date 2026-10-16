import { Plus, Star } from 'lucide-react';
import * as React from 'react';
import { Link } from 'react-router-dom';

import { Button, cn } from '@scheduler/ui';

import type { ScheduleDetail, ScheduleSummary } from '../api/schedules.ts';

import { NewScheduleDialog } from './new-schedule-dialog.tsx';

interface ScheduleSwitcherProps {
  schedules: ScheduleSummary[];
  current: ScheduleDetail;
}

/** Every schedule as a tab, the open one marked; a new one starts from the open one's hours. */
export function ScheduleSwitcher({ schedules, current }: ScheduleSwitcherProps) {
  const [creating, setCreating] = React.useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <nav aria-label="Schedules" className="-mx-1 flex max-w-full gap-1 overflow-x-auto px-1 py-1">
        {schedules.map((schedule) => {
          const active = schedule.id === current.id;
          return (
            <Link
              key={schedule.id}
              to={`/app/availability/${schedule.id}`}
              aria-current={active ? 'page' : undefined}
              aria-label={schedule.isDefault ? `${schedule.name} (default)` : undefined}
              className={cn(
                'inline-flex h-10 shrink-0 items-center gap-2 rounded-lg border px-4 text-sm font-semibold transition-colors motion-reduce:transition-none',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                active
                  ? 'border-primary/40 bg-accent text-foreground'
                  : 'border-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground',
              )}
            >
              {schedule.isDefault && (
                <Star
                  className={cn(
                    'h-3.5 w-3.5',
                    active ? 'fill-primary text-primary' : 'fill-current',
                  )}
                  aria-hidden="true"
                />
              )}
              {schedule.name}
            </Link>
          );
        })}
      </nav>
      <Button
        type="button"
        variant="ghost"
        className="text-primary hover:text-primary"
        onClick={() => {
          setCreating(true);
        }}
      >
        <Plus aria-hidden="true" />
        New schedule
      </Button>
      <NewScheduleDialog open={creating} onOpenChange={setCreating} current={current} />
    </div>
  );
}
