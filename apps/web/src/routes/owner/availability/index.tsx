import { useQuery } from '@tanstack/react-query';
import { Clock } from 'lucide-react';
import * as React from 'react';
import { Navigate } from 'react-router-dom';

import { Button, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { EmptyState, PageHeader } from '../../../components/page-header.tsx';
import { schedulesQueryOptions } from '../../../features/availability/api/schedules.ts';
import { NewScheduleDialog } from '../../../features/availability/components/new-schedule-dialog.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';

/** `/app/availability` → the default schedule (every owner gets one at signup). */
export function AvailabilityIndex() {
  const schedules = useQuery(schedulesQueryOptions);
  const [creating, setCreating] = React.useState(false);

  if (schedules.isPending) {
    return (
      <div role="status" aria-label="Loading schedules">
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }
  if (schedules.isError) return <FormAlert message={formErrorMessage(schedules.error)} />;
  const target = schedules.data.find((schedule) => schedule.isDefault) ?? schedules.data[0];
  if (target !== undefined) return <Navigate to={target.id} replace />;
  return (
    <div>
      <PageHeader
        title="Availability"
        description="When people can book you: weekly hours, dates with other hours, and time off."
      />
      <EmptyState
        icon={<Clock />}
        title="You have no schedule yet"
        action={
          <Button
            onClick={() => {
              setCreating(true);
            }}
          >
            New schedule
          </Button>
        }
      >
        A schedule holds the hours you take meetings. Your booking page offers times inside them.
      </EmptyState>
      <NewScheduleDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
