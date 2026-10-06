import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc } from '@scheduler/scheduling';

import { fixedClock } from '../../../lib/clock';
import { ConflictError, ValidationError } from '../../../lib/errors';
import type { VacationRepository } from '../vacation.repository';
import { createVacationService } from '../vacations.service';

const OWNER = 'owner-1';
const VIEW = { id: 'v-1', startDate: '2027-03-25', endDate: '2027-03-31', message: null };

function setup({ now = '2027-03-20T00:00:00Z', timeZone = 'Australia/Sydney' } = {}) {
  const vacations = {
    list: vi.fn(() => Promise.resolve([VIEW])),
    overlapping: vi.fn(() => Promise.resolve([])),
    current: vi.fn((_owner: string, today: string) =>
      Promise.resolve(today >= VIEW.startDate && today <= VIEW.endDate ? VIEW : null),
    ),
    activeBookingsIn: vi.fn(() =>
      Promise.resolve([{ uid: 'b-1', start: fromIsoUtc('2027-03-26T00:00:00Z'), title: 'Intro' }]),
    ),
    ownerTimeZone: vi.fn(() => Promise.resolve(timeZone)),
    create: vi.fn(() => Promise.resolve(VIEW)),
    remove: vi.fn(() => Promise.resolve(true)),
  } satisfies VacationRepository;
  const onAvailabilityChange = vi.fn(() => Promise.resolve());
  const service = createVacationService({
    vacations,
    clock: fixedClock(fromIsoUtc(now)),
    onAvailabilityChange,
  });
  return { service, vacations, onAvailabilityChange };
}

const INPUT = { startDate: '2027-03-25', endDate: '2027-03-31' };

describe('creating a vacation', () => {
  it('lists the bookings inside the owner-local range and invalidates availability', async () => {
    const { service, vacations, onAvailabilityChange } = setup();

    const created = await service.create(OWNER, INPUT);

    expect(created).toEqual({
      vacation: VIEW,
      bookingsInRange: [{ uid: 'b-1', startUtc: '2027-03-26T00:00:00Z', title: 'Intro' }],
    });
    // Sydney is UTC+11 until 4 April 2027: midnight 25 Mar … midnight 1 Apr local.
    expect(vacations.activeBookingsIn).toHaveBeenCalledWith(OWNER, {
      start: fromIsoUtc('2027-03-24T13:00:00Z'),
      end: fromIsoUtc('2027-03-31T13:00:00Z'),
    });
    expect(onAvailabilityChange).toHaveBeenCalledWith(OWNER);
  });

  it('refuses a range already over in the owner zone, not in UTC', async () => {
    // 14:00 UTC on 31 Mar is already 1 Apr in Sydney.
    const { service, vacations } = setup({ now: '2027-03-31T14:00:00Z' });

    await expect(service.create(OWNER, INPUT)).rejects.toBeInstanceOf(ValidationError);
    expect(vacations.create).not.toHaveBeenCalled();
  });

  it('accepts a range that ends today in the owner zone', async () => {
    const { service } = setup({ now: '2027-03-31T12:00:00Z' });

    await expect(service.create(OWNER, INPUT)).resolves.toMatchObject({ vacation: VIEW });
  });

  it('turns an overlap into a 409 with a clear message', async () => {
    const { service, vacations, onAvailabilityChange } = setup();
    vacations.create.mockRejectedValueOnce(new ConflictError('exclusion'));

    await expect(service.create(OWNER, INPUT)).rejects.toThrow(
      'This period overlaps another vacation',
    );
    expect(onAvailabilityChange).not.toHaveBeenCalled();
  });
});

describe('public vacation', () => {
  it('is set only while today (owner-local) is inside the range', async () => {
    const before = setup({ now: '2027-03-24T12:00:00Z' }).service;
    // 13:30 UTC on 24 Mar is 00:30 on the 25th in Sydney.
    const firstDay = setup({ now: '2027-03-24T13:30:00Z' }).service;

    expect(await before.publicFor(OWNER, 'Australia/Sydney')).toBeNull();
    expect(await firstDay.publicFor(OWNER, 'Australia/Sydney')).toEqual({
      until: '2027-03-31',
      message: null,
    });
  });
});

describe('removing a vacation', () => {
  it('is a 404 for a period that is not the owner’s', async () => {
    const { service, vacations } = setup();
    vacations.remove.mockResolvedValueOnce(false);

    await expect(service.remove(OWNER, 'other')).rejects.toThrow('Vacation not found');
  });
});
