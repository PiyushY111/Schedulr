import { describe, expect, it } from 'vitest';

import { defaultJobOptions, QUEUE_PREFIX } from '../defaults';

describe('defaultJobOptions', () => {
  it('retries 5 times with exponential backoff from 1 s', () => {
    expect(defaultJobOptions.attempts).toBe(5);
    expect(defaultJobOptions.backoff).toEqual({ type: 'exponential', delay: 1000 });
  });

  it('keeps completed jobs for a day and failed jobs for a week', () => {
    expect(defaultJobOptions.removeOnComplete).toEqual({ age: 86_400, count: 1000 });
    expect(defaultJobOptions.removeOnFail).toEqual({ age: 604_800 });
  });

  it('namespaces Redis keys', () => {
    expect(QUEUE_PREFIX).toBe('scheduler');
  });
});
