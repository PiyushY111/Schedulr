import { z } from 'zod';

import { locationSchema } from '@scheduler/shared';
import type { Location } from '@scheduler/shared';

/** Stored on the booking: the chosen location plus what resolving it needs later. */
export interface LocationSnapshot {
  location: Location | null;
  inviteePhone: string | null;
}

export const locationSnapshotSchema = z.object({
  location: locationSchema.nullable(),
  inviteePhone: z.string().nullable(),
});

export const snapshotOf = (json: unknown): LocationSnapshot => {
  const parsed = locationSnapshotSchema.safeParse(json);
  return parsed.success ? parsed.data : { location: null, inviteePhone: null };
};
