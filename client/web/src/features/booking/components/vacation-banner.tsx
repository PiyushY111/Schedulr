import { TreePalm } from 'lucide-react';

import type { PublicVacation } from '@scheduler/shared';
import { Alert } from '@scheduler/ui';

import { longDate } from '../../availability/lib/calendar.ts';
import { browserLocale } from '../lib/format.ts';
import { firstDateAfter } from '../lib/vacation.ts';

/** Phase 9 M6: shown on the profile and booking pages while the owner is away. */
export function VacationBanner({ name, vacation }: { name: string; vacation: PublicVacation }) {
  const locale = browserLocale();
  return (
    <Alert role="status" className="flex gap-3">
      <TreePalm className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="space-y-1">
        <p className="font-medium">
          {name} is away until {longDate(vacation.until, locale)}.
        </p>
        {/* Plain text only: React escapes it, and newlines are kept by CSS. */}
        {vacation.message && <p className="whitespace-pre-line">{vacation.message}</p>}
        <p className="text-muted-foreground">
          Bookings open again from {longDate(firstDateAfter(vacation), locale)}.
        </p>
      </div>
    </Alert>
  );
}
