import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';

import type { SendEmail } from '@scheduler/email-engine';
import type { HolidayProvider } from '@scheduler/integrations';
import { fromIsoUtc } from '@scheduler/scheduling';

import { fixedClock } from '../../../lib/clock';
import type { WorkerContext } from '../../../worker-factory';
import { createMaintenanceProcessor } from '../../maintenance';
import { createHolidaysYearly } from '../holidays-yearly';
import type { HolidayOwner, HolidaysYearlyDeps } from '../holidays-yearly';

/** Phase 9 M6 `maintenance:holidays-yearly`: on 1 December, next year for owners with a country. */
const DECEMBER_FIRST = fromIsoUtc('2026-12-01T04:00:00Z');

const provider: HolidayProvider = {
  countries: () => [
    { code: 'IN', name: 'India' },
    { code: 'US', name: 'United States' },
  ],
  list: (country, year) =>
    country === 'IN'
      ? [
          {
            key: `${String(year)}-01-26:republic-day`,
            date: `${String(year)}-01-26`,
            name: 'Republic Day',
            type: 'public',
          },
          {
            key: `${String(year)}-08-15:independence-day`,
            date: `${String(year)}-08-15`,
            name: 'Independence Day',
            type: 'public',
          },
        ]
      : [],
};

const asha: HolidayOwner = {
  id: 'owner-1',
  name: 'Asha Rao',
  email: 'asha@example.com',
  country: 'IN',
  scheduleId: 'schedule-1',
};

function setup(owners: HolidayOwner[] = [asha], overrides: Partial<HolidaysYearlyDeps> = {}) {
  const deps = {
    owners: vi.fn(() => Promise.resolve(owners)),
    importRows: vi.fn((_schedule: string, rows: readonly unknown[]) =>
      Promise.resolve(rows.length),
    ),
    provider,
    invalidate: vi.fn(() => Promise.resolve()),
    sendEmail: vi.fn(() =>
      Promise.resolve({ messageId: 'm-1', status: 'QUEUED', deduped: false }),
    ) as unknown as SendEmail & ReturnType<typeof vi.fn>,
    clock: fixedClock(DECEMBER_FIRST),
    webUrl: 'https://scheduler.example.com',
    logger: { info: vi.fn(), warn: vi.fn() },
    ...overrides,
  } satisfies HolidaysYearlyDeps;
  return { run: createHolidaysYearly(deps), deps };
}

describe('holidays-yearly', () => {
  it('imports next year on the default schedule with country-scoped keys', async () => {
    const { run, deps } = setup();

    const result = await run();

    expect(deps.importRows).toHaveBeenCalledWith('schedule-1', [
      { date: '2027-01-26', holidayKey: 'IN:2027-01-26:republic-day' },
      { date: '2027-08-15', holidayKey: 'IN:2027-08-15:independence-day' },
    ]);
    expect(deps.invalidate).toHaveBeenCalledWith('owner-1');
    expect(result).toEqual({ year: 2027, owners: 1, imported: 2, failed: 0 });
  });

  it('asks the owner to review, once per country and year', async () => {
    const { run, deps } = setup();

    await run();

    expect(deps.sendEmail).toHaveBeenCalledWith({
      template: 'account.holidays-review',
      to: { email: 'asha@example.com', name: 'Asha Rao' },
      category: 'ACCOUNT',
      dedupeKey: 'holidays:owner-1:IN:2027',
      data: {
        name: 'Asha Rao',
        countryName: 'India',
        year: 2027,
        imported: 2,
        reviewUrl: 'https://scheduler.example.com/app/availability?holidays=IN&year=2027',
      },
    });
  });

  it('works only on the owners the repository returns (those with a country)', async () => {
    const { run, deps } = setup([]);

    expect(await run()).toEqual({ year: 2027, owners: 0, imported: 0, failed: 0 });
    expect(deps.importRows).not.toHaveBeenCalled();
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it('skips an owner without a default schedule, and sends nothing when nothing was written', async () => {
    const { run, deps } = setup([
      { ...asha, scheduleId: null },
      { ...asha, id: 'owner-2', country: 'US' },
    ]);

    expect(await run()).toEqual({ year: 2027, owners: 2, imported: 0, failed: 0 });
    expect(deps.importRows).toHaveBeenCalledTimes(1);
    expect(deps.sendEmail).not.toHaveBeenCalled();
  });

  it('carries on past a failing owner, then fails the job so it is retried', async () => {
    const importRows = vi
      .fn((_schedule: string, rows: readonly unknown[]) => Promise.resolve(rows.length))
      .mockRejectedValueOnce(new Error('db down'));
    const { run, deps } = setup([asha, { ...asha, id: 'owner-2', scheduleId: 'schedule-2' }], {
      importRows,
    });

    await expect(run()).rejects.toThrow('Holiday import failed for 1 of 2 owners');
    expect(importRows).toHaveBeenCalledTimes(2);
    expect(deps.sendEmail).toHaveBeenCalledTimes(1);
    expect(deps.logger.warn).toHaveBeenCalled();
  });

  it('keeps the import when the review email cannot be queued', async () => {
    const sendEmail = vi.fn(() => Promise.reject(new Error('smtp'))) as unknown as SendEmail;
    const { run, deps } = setup([asha], { sendEmail });

    expect(await run()).toEqual({ year: 2027, owners: 1, imported: 2, failed: 0 });
    expect(deps.logger.warn).toHaveBeenCalled();
  });
});

describe('maintenance processor routing', () => {
  it('runs holidays-yearly through the maintenance queue', async () => {
    const holidaysYearly = vi.fn(() => Promise.resolve({ year: 2027 }));
    const processor = createMaintenanceProcessor({} as Redis, { holidaysYearly });

    const result = await processor({ name: 'holidays-yearly', data: {} } as Job, {
      prisma: {} as WorkerContext['prisma'],
      logger: { warn: vi.fn() } as unknown as WorkerContext['logger'],
    });

    expect(holidaysYearly).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ year: 2027 });
  });
});
