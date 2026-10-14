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

/** An empty location of `kind`, ready for its fields (single-location editors). */
export const blankLocation = (kind: LocationKind): EditableLocation => {
  switch (kind) {
    case 'in_person':
      return { kind, address: '' };
    case 'phone_invitee_calls':
      return { kind, phoneNumber: '' };
    case 'custom_link':
      return { kind, url: '' };
    default:
      return { kind };
  }
};

/** Drops emptied optional fields so the schema does not refuse an empty "Notes". */
export const compactLocation = (location: EditableLocation) =>
  Object.fromEntries(
    Object.entries(location).filter(([, value]) => value !== '' && value !== undefined),
  ) as EditableLocation;
