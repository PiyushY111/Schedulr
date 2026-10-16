import { describe, expect, it, vi } from 'vitest';

import type { Holiday, HolidayProvider } from '@scheduler/integrations';

import { fixedClock } from '../../../lib/clock';
import { NotFoundError, ValidationError } from '../../../lib/errors';
import type { HolidayRepository, HolidaySchedule, StoredOverride } from '../holidays.repository';
import { createHolidayService } from '../holidays.service';

const OWNER = 'owner-1';
const SCHEDULE = { id: 'schedule-1', timeZone: 'Asia/Kolkata' };

const holiday = (date: string, slug: string): Holiday => ({
  key: `${date}:${slug}`,
  date,
  name: slug,
  type: 'public',
});

const HOLIDAYS = [
  holiday('2027-01-26', 'republic-day'),
  holiday('2027-08-15', 'independence-day'),
  holiday('2027-10-02', 'gandhi-jayanti'),
];

const provider: HolidayProvider = {
  countries: () => [{ code: 'IN', name: 'India' }],
  list: (country) => (country === 'IN' ? HOLIDAYS : []),
};

interface Setup {
  now?: string;
  stored?: StoredOverride[];
  schedule?: HolidaySchedule | null;
}

function setup({ now = '2026-10-06T12:00:00Z', stored = [], schedule = SCHEDULE }: Setup = {}) {
  const holidays = {
    country: vi.fn(() => Promise.resolve<string | null>('IN')),
    schedule: vi.fn(() => Promise.resolve(schedule)),
    overridesIn: vi.fn(() => Promise.resolve(stored)),
    importRows: vi.fn(
      (_owner: string, _schedule: string, _country: string, rows: readonly unknown[]) =>
        Promise.resolve(rows.length),
    ),
    removeImported: vi.fn(() => Promise.resolve(2)),
  } satisfies HolidayRepository;
  const onAvailabilityChange = vi.fn(() => Promise.resolve());
  const service = createHolidayService({
    holidays,
    provider,
    clock: fixedClock(Date.parse(now)),
    onAvailabilityChange,
  });
  return { service, holidays, onAvailabilityChange };
}

describe('holiday preview', () => {
  it('marks dates already imported and dates a manual override keeps', async () => {
    const { service } = setup({
      stored: [
        { date: '2027-01-26', source: 'HOLIDAY', holidayKey: 'IN:2027-01-26:republic-day' },
        { date: '2027-08-15', source: 'MANUAL', holidayKey: null },
      ],
    });

    const preview = await service.preview(OWNER, { country: 'IN', year: 2027 });

    expect(preview).toEqual([
      {
        key: '2027-01-26:republic-day',
        date: '2027-01-26',
        name: 'republic-day',
        imported: true,
        keptManual: false,
      },
      {
        key: '2027-08-15:independence-day',
        date: '2027-08-15',
        name: 'independence-day',
        imported: false,
        keptManual: true,
      },
      {
        key: '2027-10-02:gandhi-jayanti',
        date: '2027-10-02',
        name: 'gandhi-jayanti',
        imported: false,
        keptManual: false,
      },
    ]);
  });

  it('refuses a country without holiday data', async () => {
    const { service } = setup();

    await expect(service.preview(OWNER, { country: 'ZZ', year: 2027 })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  it('is a 404 when the owner has no such schedule', async () => {
    const { service } = setup({ schedule: null });

    await expect(service.preview(OWNER, { country: 'IN', year: 2027 })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe('holiday import', () => {
  it('writes every holiday with a country-scoped key and invalidates availability', async () => {
    const { service, holidays, onAvailabilityChange } = setup();

    const result = await service.import(OWNER, { country: 'IN', year: 2027 });

    expect(holidays.importRows).toHaveBeenCalledWith(OWNER, SCHEDULE.id, 'IN', [
      { date: '2027-01-26', holidayKey: 'IN:2027-01-26:republic-day' },
      { date: '2027-08-15', holidayKey: 'IN:2027-08-15:independence-day' },
      { date: '2027-10-02', holidayKey: 'IN:2027-10-02:gandhi-jayanti' },
    ]);
    expect(result).toEqual({ imported: 3, skipped: 0 });
    expect(onAvailabilityChange).toHaveBeenCalledWith(OWNER);
  });

  it('imports only the chosen keys, and refuses an unknown key', async () => {
    const { service, holidays } = setup();

    await service.import(OWNER, { country: 'IN', year: 2027, keys: ['2027-10-02:gandhi-jayanti'] });

    expect(holidays.importRows).toHaveBeenCalledWith(OWNER, SCHEDULE.id, 'IN', [
      { date: '2027-10-02', holidayKey: 'IN:2027-10-02:gandhi-jayanti' },
    ]);
    await expect(
      service.import(OWNER, { country: 'IN', year: 2027, keys: ['2027-12-25:christmas'] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('skips dates already past in the schedule zone', async () => {
    // 20:00 UTC on 25 Jan 2027 is already 26 Jan in Kolkata: Republic Day is today, kept.
    const { service, holidays } = setup({ now: '2027-01-26T20:00:00Z' });

    const result = await service.import(OWNER, { country: 'IN', year: 2027 });

    const rows = holidays.importRows.mock.calls[0]?.[3] as { date: string }[];
    expect(rows.map((row) => row.date)).toEqual(['2027-08-15', '2027-10-02']);
    expect(result).toEqual({ imported: 2, skipped: 1 });
  });

  it('counts dates a manual override kept as skipped', async () => {
    const { service, holidays } = setup();
    holidays.importRows.mockResolvedValueOnce(2);

    expect(await service.import(OWNER, { country: 'IN', year: 2027 })).toEqual({
      imported: 2,
      skipped: 1,
    });
  });
});

describe('removing imported holidays', () => {
  it('removes the country-year prefix only and invalidates availability', async () => {
    const { service, holidays, onAvailabilityChange } = setup();

    const result = await service.remove(OWNER, { country: 'IN', year: 2027 });

    expect(holidays.removeImported).toHaveBeenCalledWith(OWNER, 'IN', 'IN:2027-', undefined);
    expect(result).toEqual({ deleted: 2 });
    expect(onAvailabilityChange).toHaveBeenCalledWith(OWNER);
  });
});

describe('countries', () => {
  it('lists the provider countries', () => {
    expect(setup().service.countries()).toEqual([{ code: 'IN', name: 'India' }]);
  });

  it("answers the owner's last imported country", async () => {
    expect(await setup().service.country(OWNER)).toEqual({ country: 'IN' });
  });
});
