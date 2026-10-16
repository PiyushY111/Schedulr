import type { Job, Queue } from 'bullmq';
import pino from 'pino';
import { describe, expect, it, vi } from 'vitest';

import {
  BLOCKLIST_SCHEDULER_ID,
  createDomainJobProcessor,
  DOMAIN_CHECK_SCHEDULER_ID,
  registerDomainSchedulers,
} from '../domain-worker';

const DOMAIN = '0b8f3c3e-7a52-4f6e-9a1d-2f6c1d5e8a90';

const jobs = () => ({
  domainCheck: vi.fn(() => Promise.resolve()),
  blocklistCheck: vi.fn(() => Promise.resolve()),
});

describe('email-domain processor (Phase 10 M9)', () => {
  it('runs a check for one domain, or all of them, and the blocklists', async () => {
    const domainJobs = jobs();
    const process = createDomainJobProcessor(domainJobs);

    await process({ name: 'domain-check', data: { domainId: DOMAIN } } as Job);
    await process({ name: 'domain-check', data: {} } as Job);
    await process({ name: 'blocklist-check', data: {} } as Job);

    expect(domainJobs.domainCheck.mock.calls).toEqual([[DOMAIN], [undefined]]);
    expect(domainJobs.blocklistCheck).toHaveBeenCalledTimes(1);
  });

  it('refuses unknown jobs and bad payloads without retrying', async () => {
    const process = createDomainJobProcessor(jobs());

    await expect(process({ name: 'nope', data: {} } as Job)).rejects.toThrow(/Unknown/);
    await expect(
      process({ name: 'domain-check', data: { domainId: 'x' } } as Job),
    ).rejects.toMatchObject({ name: 'UnrecoverableError' });
  });
});

describe('registerDomainSchedulers', () => {
  it('checks DNS daily at 05:00 UTC and the blocklists at 05:30 UTC, under stable ids', async () => {
    const upsertJobScheduler = vi.fn(() => Promise.resolve());

    await registerDomainSchedulers(
      { upsertJobScheduler } as unknown as Queue,
      pino({ level: 'silent' }),
    );

    expect(upsertJobScheduler).toHaveBeenCalledWith(
      DOMAIN_CHECK_SCHEDULER_ID,
      { pattern: '0 5 * * *', tz: 'UTC' },
      expect.objectContaining({ name: 'domain-check', data: {} }),
    );
    expect(upsertJobScheduler).toHaveBeenCalledWith(
      BLOCKLIST_SCHEDULER_ID,
      { pattern: '30 5 * * *', tz: 'UTC' },
      expect.objectContaining({ name: 'blocklist-check', data: {} }),
    );
    expect([DOMAIN_CHECK_SCHEDULER_ID, BLOCKLIST_SCHEDULER_ID]).toEqual([
      'email-domain:daily-check',
      'email-domain:blocklists',
    ]);
  });
});
