import { z } from 'zod';

import type { BookingTab } from '@scheduler/shared';

import { fieldError } from '../../lib/errors';

const cursorSchema = z.strictObject({
  k: z.iso.datetime(),
  id: z.uuid(),
  t: z.enum(['upcoming', 'past', 'cancelled', 'pending']),
});

export interface BookingCursor {
  /** The sort key of the last row seen (start, or cancel time for the cancelled tab). */
  key: string;
  id: string;
  tab: BookingTab;
}

/** Opaque keyset cursor: base64url JSON of the last row's sort key and id, plus its tab. */
export const encodeCursor = ({ key, id, tab }: BookingCursor): string =>
  Buffer.from(JSON.stringify({ k: key, id, t: tab })).toString('base64url');

/** A cursor that doesn't parse, or belongs to another tab, is a 400: start again from page 1. */
export function decodeCursor(raw: string, tab: BookingTab): BookingCursor {
  let parsed: z.ZodSafeParseResult<z.infer<typeof cursorSchema>>;
  try {
    parsed = cursorSchema.safeParse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
  } catch {
    parsed = cursorSchema.safeParse(null);
  }
  if (!parsed.success || parsed.data.t !== tab) {
    throw fieldError(
      ['cursor'],
      'This page link is no longer valid; start again from the first page',
      'query',
    );
  }
  return { key: parsed.data.k, id: parsed.data.id, tab: parsed.data.t };
}
