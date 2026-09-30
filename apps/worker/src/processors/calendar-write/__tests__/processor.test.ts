import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';

import {
  ConnectionMissingError,
  ProviderRateLimitError,
  ProviderReauthRequiredError,
} from '@scheduler/integrations';

import type { CalendarWriter } from '../calendar-writer';
import { createCalendarWriteProcessor, createLoggingSink } from '../processor';

const logger = pino({ level: 'silent' });
const job = (name: string) => ({ name, data: {} }) as unknown as Job;

function failingWith(error: Error): CalendarWriter {
  const fail = () => Promise.reject(error);
  return { upsert: fail, cancel: fail, ensureMeetLink: fail };
}

describe('calendar-write processor errors', () => {
  it.each([
    ['a missing connection', new ConnectionMissingError('c')],
    ['a revoked grant', new ProviderReauthRequiredError()],
  ])('turns %s into an unrecoverable failure', async (_label, error) => {
    const run = createCalendarWriteProcessor(failingWith(error));

    await expect(run(job('upsert-event'), { prisma: {} as never, logger })).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });

  it('lets retryable errors through for BullMQ to retry', async () => {
    const error = new ProviderRateLimitError(5000);
    const run = createCalendarWriteProcessor(failingWith(error));

    await expect(run(job('ensure-meet-link'), { prisma: {} as never, logger })).rejects.toBe(error);
  });
});

describe('logging sink', () => {
  it('logs writes, Meet failures and refused writes', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const sink = createLoggingSink(log as unknown as typeof logger);
    const result = {
      bookingId: 'b',
      version: 1,
      externalEventId: 'e',
      calendarExternalId: 'c',
      htmlLink: '',
      meetingUrl: null,
    };

    await sink.recorded({ ...result, conferenceStatus: 'success' });
    await sink.recorded({ ...result, conferenceStatus: 'failure' });
    await sink.failed({ bookingId: 'b', version: 1, error: 'no_destination' });

    expect(log.info).toHaveBeenCalledTimes(2);
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'no_destination' }),
      'Calendar event not written',
    );
  });
});
