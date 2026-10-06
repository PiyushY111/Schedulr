import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { googleBlockEventIdFor, googleEventIdFor } from '../event-id';

const BASE32HEX = /^[a-v0-9]{5,1024}$/;

describe('googleEventIdFor', () => {
  it('is deterministic and uses only base32hex characters', () => {
    fc.assert(
      fc.property(fc.uuid(), (bookingId) => {
        const id = googleEventIdFor(bookingId);
        expect(id).toMatch(BASE32HEX);
        expect(googleEventIdFor(bookingId)).toBe(id);
      }),
      { numRuns: 1000 },
    );
  });

  it('prefixes the hex of the booking id', () => {
    expect(googleEventIdFor('0B1C8A1E-3F7E-4C1A-9B7A-2A4F8F7B9C10')).toBe(
      'sch0b1c8a1e3f7e4c1a9b7a2a4f8f7b9c10',
    );
  });
});

describe('googleBlockEventIdFor', () => {
  it('is base32hex and never collides with a booking id for the same uuid', () => {
    fc.assert(
      fc.property(fc.uuid(), (id) => {
        expect(googleBlockEventIdFor(id)).toMatch(BASE32HEX);
        expect(googleBlockEventIdFor(id)).not.toBe(googleEventIdFor(id));
      }),
      { numRuns: 200 },
    );
  });
});
