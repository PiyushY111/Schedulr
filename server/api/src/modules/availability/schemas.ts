import { z } from 'zod';

import { daysBetween, isValidZone, parseLocalDate } from '@scheduler/scheduling';
import type { IanaZone, LocalDate } from '@scheduler/scheduling';
import { MAX_SLOTS_RANGE_DAYS } from '@scheduler/shared';

const localDate = z.string().transform((value, ctx): LocalDate => {
  try {
    return parseLocalDate(value);
  } catch {
    ctx.addIssue({ code: 'custom', message: 'Use a real date (YYYY-MM-DD)' });
    return z.NEVER;
  }
});

/** Canonical names only: `asia/kolkata` is refused, so one zone never makes two cache entries. */
const zone = z
  .string()
  .refine(
    (value): value is IanaZone => isValidZone(value),
    'Use a time zone such as Europe/Berlin',
  );

const RANGE = {
  from: localDate,
  to: localDate,
  tz: zone,
  duration: z.coerce.number({ error: 'Choose a listed duration' }).int().positive().optional(),
};

function checkSpan({ from, to }: { from: LocalDate; to: LocalDate }, ctx: z.RefinementCtx) {
  if (to < from) {
    ctx.addIssue({
      code: 'custom',
      path: ['to'],
      message: 'The end date must be on or after the start date',
    });
  } else if (daysBetween(from, to) > MAX_SLOTS_RANGE_DAYS) {
    ctx.addIssue({
      code: 'custom',
      path: ['to'],
      message: `Ask for at most ${String(MAX_SLOTS_RANGE_DAYS)} days at a time`,
    });
  }
}

/** `from`/`to` are dates in the invitee's zone `tz`, both inclusive. */
export const slotsQuerySchema = z.object(RANGE).superRefine(checkSpan);
export const previewQuerySchema = z
  .object({ ...RANGE, eventTypeId: z.uuid('Choose an event type') })
  .superRefine(checkSpan);

export type SlotsQuery = z.output<typeof slotsQuerySchema>;
export type PreviewQuery = z.output<typeof previewQuerySchema>;
