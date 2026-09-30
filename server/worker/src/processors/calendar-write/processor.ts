import { UnrecoverableError } from 'bullmq';
import type { Job } from 'bullmq';

import {
  ConnectionMissingError,
  ProviderNotConfiguredError,
  ProviderPermissionError,
  ProviderReauthRequiredError,
} from '@scheduler/integrations';
import type {
  CalendarWriteSnapshot,
  CancelEventPayload,
  EnsureMeetLinkPayload,
} from '@scheduler/jobs';

import type { JobProcessor, WorkerContext } from '../../worker-factory';

import type { CalendarWriter } from './calendar-writer';
import type { WriteResultSink } from './ports';

/** Phase 5 sink: the outcome goes to the logs (and the job result, which the dev CLI prints). */
export function createLoggingSink(logger: WorkerContext['logger']): WriteResultSink {
  return {
    recorded: (result) => {
      logger.info({ event: 'calendar.write_recorded', ...result }, 'Calendar event written');
      if (result.conferenceStatus === 'failure')
        logger.error({ bookingId: result.bookingId }, 'Google could not create the Meet link');
      return Promise.resolve();
    },
    failed: (failure) => {
      logger.warn({ event: 'calendar.write_failed', ...failure }, 'Calendar event not written');
      return Promise.resolve();
    },
  };
}

export function createCalendarWriteProcessor(writer: CalendarWriter): JobProcessor {
  return async (job: Job, context: WorkerContext) => {
    try {
      switch (job.name) {
        case 'upsert-event':
          return await writer.upsert(job.data as CalendarWriteSnapshot);
        case 'cancel-event':
          return await writer.cancel(job.data as CancelEventPayload);
        case 'ensure-meet-link':
          return await writer.ensureMeetLink(job.data as EnsureMeetLinkPayload);
        default:
          throw new UnrecoverableError(`Unknown calendar-write job ${job.name}`);
      }
    } catch (error) {
      if (error instanceof ConnectionMissingError) throw new UnrecoverableError('no_destination');
      if (
        error instanceof ProviderReauthRequiredError ||
        error instanceof ProviderPermissionError ||
        error instanceof ProviderNotConfiguredError
      ) {
        context.logger.warn(
          { err: error, jobName: job.name },
          'Calendar write stopped: the connection needs attention',
        );
        throw new UnrecoverableError(error.name);
      }
      throw error;
    }
  };
}
