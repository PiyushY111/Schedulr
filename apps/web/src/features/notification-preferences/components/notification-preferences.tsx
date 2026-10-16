import { Skeleton } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useNotificationPreferences } from '../api.ts';

import { BookingAlerts } from './booking-alerts.tsx';
import { DigestSettings } from './digest-settings.tsx';
import { EmailTracking } from './email-tracking.tsx';

/** Loads the preferences once for the booking-alert and digest sections. */
function usePreferencesSection() {
  const preferences = useNotificationPreferences();
  const fallback = preferences.isError ? (
    <FormAlert message={formErrorMessage(preferences.error)} />
  ) : (
    <Skeleton className="h-40 w-full" aria-label="Loading notification preferences" />
  );
  return { data: preferences.data, fallback };
}

export function BookingAlertsSection() {
  const { data, fallback } = usePreferencesSection();
  return data === undefined ? fallback : <BookingAlerts preferences={data} />;
}

export function DigestSection() {
  const { data } = usePreferencesSection();
  // The booking-alert section above shows the loading and error states once.
  return data === undefined ? null : <DigestSettings preferences={data} />;
}

/** Phase 10 M8: only when the server has tracking enabled (otherwise the switches do nothing). */
export function EmailTrackingSection() {
  const { data } = usePreferencesSection();
  return data?.trackingAvailable === true ? <EmailTracking preferences={data} /> : null;
}
