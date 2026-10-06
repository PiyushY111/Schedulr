import {
  ConnectionMissingError,
  ProviderError,
  ProviderPermissionError,
  ProviderReauthRequiredError,
} from '@scheduler/integrations';

import { ConflictError, ServiceUnavailableError } from '../../lib/errors';
import type { AppError } from '../../lib/errors';

/** Messages point the owner at Integrations: a block lives in their Google calendar (D3). */
export const NO_DESTINATION =
  'Connect Google Calendar and choose a calendar for new events in Integrations to block time';
export const RECONNECT = 'Reconnect Google Calendar in Integrations to change blocked time';
const READ_ONLY = 'The calendar for new events is read-only: choose another one in Integrations';

/** A Google failure during a block write, as the owner should see it; anything else unchanged. */
export function translateProviderError(error: unknown): unknown {
  if (error instanceof ProviderReauthRequiredError || error instanceof ConnectionMissingError) {
    return new ConflictError(RECONNECT, { cause: error });
  }
  if (error instanceof ProviderPermissionError) {
    return new ConflictError(READ_ONLY, { cause: error });
  }
  if (error instanceof ProviderError) {
    return new ServiceUnavailableError('Google Calendar is not answering right now; try again', {
      cause: error,
    });
  }
  return error;
}

export const noDestination = (): AppError => new ConflictError(NO_DESTINATION);
