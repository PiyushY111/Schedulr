import type { NotificationPreferencesView } from '@scheduler/shared';
import { toast } from '@scheduler/ui';

import { formErrorMessage } from '../../../lib/form-errors.ts';
import { useSaveNotificationPreferences } from '../api.ts';

/** `change(patch)`: the current preferences with `patch` applied, saved at once. */
export function usePreferenceChange(current: NotificationPreferencesView) {
  const save = useSaveNotificationPreferences();
  return (patch: Partial<NotificationPreferencesView>) => {
    save.mutate(
      { ...current, ...patch },
      { onError: (error) => toast.error(formErrorMessage(error)) },
    );
  };
}
