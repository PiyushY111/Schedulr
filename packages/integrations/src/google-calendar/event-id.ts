/**
 * Google event ids use base32hex (`[a-v0-9]`, 5–1024 characters). A UUID's hex digits are a
 * subset, and `s`, `c`, `h` are in `a–v`, so the id is simply `sch` + the booking id's hex. The
 * same booking always maps to the same event: a retried insert gets a 409 instead of a duplicate.
 */
export const googleEventIdFor = (bookingId: string): string =>
  `sch${bookingId.replaceAll('-', '').toLowerCase()}`;

/** Phase 13 M5: one event per recurring series (`srs` + the series id's hex). */
export const googleSeriesEventIdFor = (seriesId: string): string =>
  `srs${seriesId.replaceAll('-', '').toLowerCase()}`;

/** The id our event has in Google: the series' for a series event, else the booking's. */
export const calendarEventIdFor = (key: { bookingId: string; seriesId?: string | undefined }) =>
  key.seriesId === undefined
    ? googleEventIdFor(key.bookingId)
    : googleSeriesEventIdFor(key.seriesId);

/** Phase 9 M7: the same scheme for owner blocks (`blk` + the block id's hex). */
export const googleBlockEventIdFor = (blockId: string): string =>
  `blk${blockId.replaceAll('-', '').toLowerCase()}`;
