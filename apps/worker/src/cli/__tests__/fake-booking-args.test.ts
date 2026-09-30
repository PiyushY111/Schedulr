import { describe, expect, it } from 'vitest';

import { fromIsoUtc } from '@scheduler/scheduling';

import { assertNotProduction, CliUsageError, parseFakeBookingArgs } from '../fake-booking-args';

const ID = '0B1C8A1E-3F7E-4C1A-9B7A-2A4F8F7B9C10';

describe('dev:fake-booking arguments', () => {
  it('reads a wall time in the given zone and the duration', () => {
    expect(
      parseFakeBookingArgs([
        '--start',
        '2026-10-06T10:00',
        '--tz',
        'Asia/Kolkata',
        '--duration',
        '45',
        '--attendee',
        'sam@example.com',
        '--meet',
      ]),
    ).toEqual({
      action: 'upsert',
      bookingId: undefined,
      start: fromIsoUtc('2026-10-06T04:30:00Z'),
      end: fromIsoUtc('2026-10-06T05:15:00Z'),
      timeZone: 'Asia/Kolkata',
      attendee: 'sam@example.com',
      meet: true,
    });
  });

  it('reschedules and cancels a given booking', () => {
    expect(parseFakeBookingArgs(['--reschedule', ID, '--start', '2026-10-07T09:00'])).toMatchObject(
      { action: 'upsert', bookingId: ID.toLowerCase(), meet: false },
    );
    expect(parseFakeBookingArgs(['--cancel', ID])).toEqual({
      action: 'cancel',
      bookingId: ID.toLowerCase(),
    });
  });

  it.each([
    [[], /--start is required/],
    [['--start', '6 Oct 10am'], /--start must look like/],
    [['--start', '2026-10-06T10:00', '--tz', 'Mars/Base'], /Unknown time zone/],
    [['--start', '2026-10-06T10:00', '--duration', '0'], /--duration/],
    [['--start', '2026-10-06T10:00', '--attendee', 'nope'], /--attendee/],
    [['--cancel', 'abc'], /--cancel needs/],
    [['--reschedule', 'abc', '--start', '2026-10-06T10:00'], /--reschedule needs/],
  ])('refuses %j', (argv, message) => {
    expect(() => parseFakeBookingArgs(argv)).toThrow(message);
  });

  it('refuses unknown flags and production', () => {
    expect(() => parseFakeBookingArgs(['--start', '2026-10-06T10:00', '--nope'])).toThrow();
    expect(() => {
      assertNotProduction('production');
    }).toThrow(CliUsageError);
    expect(() => {
      assertNotProduction('development');
    }).not.toThrow();
  });
});
