/** Plain errors: this package has no API dependency, so callers map them (e.g. to VALIDATION_FAILED). */
export class InvalidZoneError extends Error {
  constructor(zone: string) {
    super(`Not an IANA time zone: "${zone}"`);
    this.name = 'InvalidZoneError';
  }
}

export class InvalidDateError extends Error {
  constructor(value: string, expected: string) {
    super(`Not ${expected}: "${value}"`);
    this.name = 'InvalidDateError';
  }
}
