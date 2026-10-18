import { describe, expect, it, vi } from 'vitest';

import { fromIsoUtc } from '@scheduler/scheduling';

import { fixedClock } from '../../../lib/clock';
import { AppError, ValidationError } from '../../../lib/errors';
import type { SlotBooking } from '../../availability/repository';
import { HoldOverlapError } from '../durable.repository';
import type { DurableHold, HoldTx, NewDurableHold } from '../durable.repository';
import { MAX_ACTIVE_HOLDS_PER_OWNER, createDurableHoldService } from '../durable.service';
import type { DurableHoldServiceDeps } from '../durable.service';

const NOW = fromIsoUtc('2026-10-01T12:00:00Z');
const HOUR_MS = 3_600_000;
const OWNER = 'owner-1';
const POLL = '7d1c2b3a-0000-4000-8000-000000000001';
const at = (time: string) => fromIsoUtc(`2026-10-05T${time}:00Z`);
const range = (from: string, to: string) => ({ start: at(from), end: at(to) });

const stored = (hold: Omit<NewDurableHold, 'createdAt'>, id: string): DurableHold => ({
  id,
  ownerId: hold.ownerId,
  source: hold.source,
  sourceId: hold.sourceId,
  optionRef: hold.optionRef,
  start: hold.range.start,
  end: hold.range.end,
  expiresAt: hold.expiresAt,
  releasedAt: null,
});

function setup({
  bookings = [] as SlotBooking[],
  holds = [] as DurableHold[],
  insertError = null as Error | null,
  liveCount = 0,
} = {}) {
  let count = 0;
  const tx = {
    slots: { findActiveBookings: vi.fn(() => Promise.resolve(bookings)) },
    holds: {
      activeFor: vi.fn(() => Promise.resolve(holds)),
      countActive: vi.fn(() => Promise.resolve(liveCount)),
      insert: vi.fn((hold: NewDurableHold) => {
        if (insertError !== null) return Promise.reject(insertError);
        count += 1;
        return Promise.resolve(stored(hold, `h-${String(count)}`));
      }),
    },
  };
  const repository = {
    withHostLock: vi.fn((_hostId: string, work: (t: HoldTx) => Promise<unknown>) =>
      work(tx as unknown as HoldTx),
    ),
    activeFor: vi.fn(() => Promise.resolve(holds)),
    release: vi.fn(() => Promise.resolve(true)),
    releaseBySource: vi.fn(() => Promise.resolve(2)),
  };
  const onAvailabilityChange = vi.fn(() => Promise.resolve());
  const scheduleExpiry = vi.fn(() => Promise.resolve());
  const logger = { warn: vi.fn() };
  const deps = {
    holds: repository,
    clock: fixedClock(NOW),
    onAvailabilityChange,
    scheduleExpiry,
    logger,
  } as unknown as DurableHoldServiceDeps;
  return {
    service: createDurableHoldService(deps),
    tx,
    repository,
    onAvailabilityChange,
    scheduleExpiry,
    logger,
  };
}

const request = (from: string, to: string, optionRef: string | null = null) => ({
  source: 'POLL' as const,
  sourceId: POLL,
  optionRef,
  range: range(from, to),
  expiresAt: NOW + 24 * HOUR_MS,
});

describe('durable hold service (Phase 11 M1)', () => {
  it('creates holds under the per-host booking lock, then busts the cache and schedules expiry', async () => {
    const { service, repository, tx, onAvailabilityChange, scheduleExpiry } = setup();

    const created = await service.create(OWNER, [
      request('10:00', '10:30', 'opt-1'),
      request('11:00', '11:30', 'opt-2'),
    ]);

    expect(repository.withHostLock).toHaveBeenCalledWith(OWNER, expect.any(Function));
    expect(tx.holds.insert).toHaveBeenCalledTimes(2);
    // createdAt comes from the app clock, the same clock a later release uses.
    expect(tx.holds.insert).toHaveBeenCalledWith({
      ownerId: OWNER,
      ...request('10:00', '10:30', 'opt-1'),
      createdAt: NOW,
    });
    expect(created.map((hold) => hold.id)).toEqual(['h-1', 'h-2']);
    expect(onAvailabilityChange).toHaveBeenCalledWith(OWNER);
    expect(scheduleExpiry).toHaveBeenCalledWith({
      holdId: 'h-1',
      ownerId: OWNER,
      expiresAt: NOW + 24 * HOUR_MS,
    });
    expect(scheduleExpiry).toHaveBeenCalledTimes(2);
  });

  it('refuses time an active booking (with its buffers) already takes', async () => {
    const booking: SlotBooking = {
      id: 'b-1',
      start: at('09:00'),
      end: at('09:30'),
      eventTypeId: 'e-1',
      bufferBeforeMin: 0,
      bufferAfterMin: 15,
      seatLimit: null,
      seatsTaken: 0,
    };
    const { service, tx } = setup({ bookings: [booking] });

    const refused = service.create(OWNER, [request('09:30', '10:00')]);

    await expect(refused).rejects.toBeInstanceOf(AppError);
    await expect(refused).rejects.toMatchObject({ status: 409, code: 'SLOT_TAKEN' });
    expect(tx.holds.insert).not.toHaveBeenCalled();
  });

  it('caps the live holds an owner can keep (429), counted under the lock', async () => {
    const { service, tx } = setup({ liveCount: MAX_ACTIVE_HOLDS_PER_OWNER - 1 });

    const refused = service.create(OWNER, [
      request('10:00', '10:30', 'opt-1'),
      request('11:00', '11:30', 'opt-2'),
    ]);

    await expect(refused).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    expect(tx.holds.countActive).toHaveBeenCalledWith(OWNER, NOW);
    expect(tx.holds.insert).not.toHaveBeenCalled();
  });

  it('allows holds up to the cap exactly', async () => {
    const { service } = setup({ liveCount: MAX_ACTIVE_HOLDS_PER_OWNER - 1 });

    await expect(service.create(OWNER, [request('10:00', '10:30')])).resolves.toHaveLength(1);
  });

  it('refuses time another active hold (any source) covers', async () => {
    const other = stored(
      { ...request('10:00', '11:00'), ownerId: OWNER, source: 'SNIPPET', sourceId: 's-1' },
      'h-9',
    );
    const { service, tx } = setup({ holds: [other] });

    await expect(service.create(OWNER, [request('10:30', '11:30')])).rejects.toMatchObject({
      status: 409,
      code: 'SLOT_HELD',
    });
    expect(tx.holds.insert).not.toHaveBeenCalled();
  });

  it('reports the exclusion constraint as SLOT_HELD too', async () => {
    const { service } = setup({ insertError: new HoldOverlapError() });

    await expect(service.create(OWNER, [request('10:00', '10:30')])).rejects.toMatchObject({
      code: 'SLOT_HELD',
    });
  });

  it.each([
    ['nothing to hold', []],
    ['an empty range', [request('10:00', '10:00')]],
    ['an expiry in the past', [{ ...request('10:00', '10:30'), expiresAt: NOW }]],
    ['two overlapping ranges', [request('10:00', '11:00'), request('10:30', '11:30')]],
  ])('rejects %s before taking the lock', async (_label, items) => {
    const { service, repository } = setup();

    await expect(service.create(OWNER, items)).rejects.toBeInstanceOf(ValidationError);
    expect(repository.withHostLock).not.toHaveBeenCalled();
  });

  it('keeps the holds when only the expiry job could not be queued', async () => {
    const { service, scheduleExpiry, logger } = setup();
    scheduleExpiry.mockRejectedValueOnce(new Error('redis down'));

    await expect(service.create(OWNER, [request('10:00', '10:30')])).resolves.toHaveLength(1);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('releases one hold or a whole source, busting the cache only when something changed', async () => {
    const { service, repository, onAvailabilityChange } = setup();

    await expect(service.release(OWNER, 'h-1')).resolves.toBe(true);
    await expect(service.releaseBySource(OWNER, 'POLL', POLL)).resolves.toBe(2);
    expect(repository.release).toHaveBeenCalledWith(OWNER, 'h-1', NOW);
    expect(repository.releaseBySource).toHaveBeenCalledWith(OWNER, 'POLL', POLL, NOW);
    expect(onAvailabilityChange).toHaveBeenCalledTimes(2);

    repository.release.mockResolvedValueOnce(false);
    repository.releaseBySource.mockResolvedValueOnce(0);
    await service.release(OWNER, 'gone');
    await service.releaseBySource(OWNER, 'POLL', POLL);
    expect(onAvailabilityChange).toHaveBeenCalledTimes(2);
  });

  it('lists the owner holds active at the service clock', async () => {
    const { service, repository } = setup();

    await service.activeFor(OWNER, range('09:00', '17:00'));

    expect(repository.activeFor).toHaveBeenCalledWith(OWNER, range('09:00', '17:00'), NOW);
  });
});
