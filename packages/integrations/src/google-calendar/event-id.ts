/**
 * Google event ids use base32hex (`[a-v0-9]`, 5–1024 characters). A UUID's hex digits are a
 * subset, and `s`, `c`, `h` are in `a–v`, so the id is simply `sch` + the booking id's hex. The
 * same booking always maps to the same event: a retried insert gets a 409 instead of a duplicate.
 */
export const googleEventIdFor = (bookingId: string): string =>
  `sch${bookingId.replaceAll('-', '').toLowerCase()}`;
