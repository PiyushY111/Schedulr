import { z } from 'zod';

import { fieldError } from '../../lib/errors';

const cursorSchema = z.strictObject({ c: z.iso.datetime(), id: z.uuid() });

/** The last row seen: newest-first lists continue strictly after (`createdAt`, `id`). */
export interface LogCursor {
  createdAt: string;
  id: string;
}

/** Opaque keyset cursor: base64url JSON of the last row's `createdAt` and id. */
export const encodeLogCursor = ({ createdAt, id }: LogCursor): string =>
  Buffer.from(JSON.stringify({ c: createdAt, id })).toString('base64url');

/** A cursor that does not parse is a 400: start again from the first page. */
export function decodeLogCursor(raw: string): LogCursor {
  let parsed: z.ZodSafeParseResult<z.infer<typeof cursorSchema>>;
  try {
    parsed = cursorSchema.safeParse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
  } catch {
    parsed = cursorSchema.safeParse(null);
  }
  if (!parsed.success) {
    throw fieldError(['cursor'], 'This page link is no longer valid; start again', 'query');
  }
  return { createdAt: parsed.data.c, id: parsed.data.id };
}

/** One page from `limit + 1` rows: the extra row only says whether there is a next page. */
export function pageOf<T extends { id: string; createdAt: Date }>(
  rows: readonly T[],
  limit: number,
): { rows: T[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    rows: page,
    nextCursor:
      rows.length > limit && last !== undefined
        ? encodeLogCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
        : null,
  };
}
