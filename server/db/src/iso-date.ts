const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * `@db.Date` columns come back as JS Dates at UTC midnight. These helpers convert to and from
 * `YYYY-MM-DD` in UTC only, so the server's own time zone can never shift a date.
 */
export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function fromIsoDate(value: string): Date {
  const match = ISO_DATE.exec(value);
  const date = match
    ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
    : null;
  if (date === null || toIsoDate(date) !== value) {
    throw new RangeError(`Expected a real calendar date as YYYY-MM-DD, got "${value}"`);
  }
  return date;
}
