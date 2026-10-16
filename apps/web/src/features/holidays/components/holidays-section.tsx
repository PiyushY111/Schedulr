import { Card, CardContent } from '@scheduler/ui';

import { HolidayImportDialog } from './holiday-import-dialog.tsx';

/** The rules page's holiday card: what an import does, and the dialog to run one. */
export function HolidaysSection({ timeZone, locale }: { timeZone: string; locale: string }) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Imported holidays become unavailable days on your default schedule. Next year’s are added
          for you each December, and you get an email to review them.
        </p>
        <HolidayImportDialog timeZone={timeZone} locale={locale} />
      </CardContent>
    </Card>
  );
}
