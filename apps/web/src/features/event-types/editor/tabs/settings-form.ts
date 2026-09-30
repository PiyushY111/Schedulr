import { get } from 'react-hook-form';
import type { UseFormReturn } from 'react-hook-form';

import type { EventSettings } from '@scheduler/shared';

export type SettingsForm = UseFormReturn<EventSettings>;

export const settingsMessage = (form: SettingsForm, path: string) =>
  (get(form.formState.errors, path) as { message?: string } | undefined)?.message;
