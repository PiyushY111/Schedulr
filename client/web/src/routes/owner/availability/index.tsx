import { useQuery } from '@tanstack/react-query';
import * as React from 'react';
import { Navigate } from 'react-router-dom';

import { Button, Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { schedulesQueryOptions } from '../../../features/availability/api/schedules.ts';
import { NewScheduleDialog } from '../../../features/availability/components/new-schedule-dialog.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';

/** `/app/availability` → the default schedule (every owner gets one at signup). */
export function AvailabilityIndex() {
  const schedules = useQuery(schedulesQueryOptions);
  const [creating, setCreating] = React.useState(false);

  if (schedules.isPending)
    return <Skeleton className="h-64 w-full" aria-label="Loading schedules" />;
  if (schedules.isError) return <FormAlert message={formErrorMessage(schedules.error)} />;
  const target = schedules.data.find((schedule) => schedule.isDefault) ?? schedules.data[0];
  if (target !== undefined) return <Navigate to={target.id} replace />;
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-bold tracking-tight">Availability</h1>
      <p className="text-muted-foreground">You have no schedule yet.</p>
      <Button
        onClick={() => {
          setCreating(true);
        }}
      >
        New schedule
      </Button>
      <NewScheduleDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
