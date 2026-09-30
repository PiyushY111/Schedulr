import { parseArgs } from 'node:util';

import { MINUTE_MS, parseLocalDate, parseZone, wallTimeToUtc } from '@scheduler/scheduling';
import type { EpochMs, IanaZone } from '@scheduler/scheduling';

export type FakeBookingCommand =
  | {
      action: 'upsert';
      /** Set for --reschedule (the booking to move); otherwise a new booking. */
      bookingId: string | undefined;
      start: EpochMs;
      end: EpochMs;
      timeZone: IanaZone;
      attendee: string;
      meet: boolean;
    }
  | { action: 'cancel'; bookingId: string };

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
  }
}

export const USAGE = `Usage: pnpm --filter @scheduler/worker dev:fake-booking \\
  --start "2026-10-06T10:00" --tz Asia/Kolkata --duration 30 --attendee test@example.com [--meet]
  [--reschedule <bookingId> --start … ] | [--cancel <bookingId>]`;

const LOCAL_START = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DURATION_MIN = 720;

/** A dev tool that writes to a real Google calendar: never in production. */
export function assertNotProduction(nodeEnv: string): void {
  if (nodeEnv === 'production')
    throw new CliUsageError('dev:fake-booking refuses to run in production');
}

function startInstant(start: string, zone: IanaZone): EpochMs {
  const match = LOCAL_START.exec(start);
  if (!match)
    throw new CliUsageError('--start must look like 2026-10-06T10:00 (wall time in --tz)');
  const [, date = '', hours = '', minutes = ''] = match;
  return wallTimeToUtc(parseLocalDate(date), Number(hours) * 60 + Number(minutes), zone, 'start');
}

export function parseFakeBookingArgs(argv: readonly string[]): FakeBookingCommand {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      start: { type: 'string' },
      tz: { type: 'string', default: 'UTC' },
      duration: { type: 'string', default: '30' },
      attendee: { type: 'string', default: 'test@example.com' },
      meet: { type: 'boolean', default: false },
      cancel: { type: 'string' },
      reschedule: { type: 'string' },
    },
    strict: true,
  });

  if (values.cancel !== undefined) {
    if (!UUID.test(values.cancel)) throw new CliUsageError('--cancel needs a booking id (UUID)');
    return { action: 'cancel', bookingId: values.cancel.toLowerCase() };
  }
  if (values.start === undefined) throw new CliUsageError(`--start is required\n${USAGE}`);
  if (values.reschedule !== undefined && !UUID.test(values.reschedule)) {
    throw new CliUsageError('--reschedule needs a booking id (UUID)');
  }
  let zone: IanaZone;
  try {
    zone = parseZone(values.tz);
  } catch {
    throw new CliUsageError(`Unknown time zone: ${values.tz}`);
  }
  const duration = Number(values.duration);
  if (!Number.isInteger(duration) || duration < 5 || duration > MAX_DURATION_MIN) {
    throw new CliUsageError('--duration must be a whole number of minutes (5–720)');
  }
  if (!EMAIL.test(values.attendee)) throw new CliUsageError('--attendee must be an email address');
  const start = startInstant(values.start, zone);
  return {
    action: 'upsert',
    bookingId: values.reschedule?.toLowerCase(),
    start,
    end: start + duration * MINUTE_MS,
    timeZone: zone,
    attendee: values.attendee,
    meet: values.meet,
  };
}
