import type { LocationInput, LocationKind } from '@scheduler/shared';

/** What the form holds while editing (the schema turns it into a `Location` on save). */
export type EditableLocation = LocationInput;

export const LOCATION_LABELS: Record<LocationKind, string> = {
  in_person: 'In person',
  phone_host_calls: 'You call the invitee',
  phone_invitee_calls: 'Invitee calls you',
  custom_link: 'Custom link',
  google_meet: 'Google Meet',
  ask_invitee: 'Ask the invitee',
};
