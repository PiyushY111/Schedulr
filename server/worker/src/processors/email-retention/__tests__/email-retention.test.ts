import { describe, expect, it, vi } from 'vitest';

import {
  createEmailRetention,
  MAX_BATCHES_PER_RUN,
  RETENTION_BATCH_SIZE,
} from '../email-retention';
import type { EmailRetentionRepository } from '../email-retention';

const DAY_MS = 86_400_000;
const NOW = Date.UTC(2026, 9, 14, 3, 30);

function setup(retentionDays: number, batches: number[]) {
  const queue = [...batches];
  const repository: EmailRetentionRepository = {
    purgeBatch: vi.fn(() => Promise.resolve(queue.shift() ?? 0)),
  };
  const logger = { info: vi.fn(), warn: vi.fn() };
  const retention = createEmailRetention({
    repository,
    retentionDays,
    clock: { now: () => NOW },
    logger,
  });
  return { retention, repository, logger };
}

describe('email body retention (Phase 10 M8)', () => {
  it('purges bodies older than the retention period in batches until a short one', async () => {
    // Arrange
    const { retention, repository } = setup(30, [RETENTION_BATCH_SIZE, RETENTION_BATCH_SIZE, 12]);

    // Act
    const result = await retention.run();

    // Assert
    expect(RETENTION_BATCH_SIZE).toBe(1_000);
    expect(repository.purgeBatch).toHaveBeenCalledTimes(3);
    expect(repository.purgeBatch).toHaveBeenCalledWith({
      createdBefore: NOW - 30 * DAY_MS,
      purgedAt: NOW,
      limit: RETENTION_BATCH_SIZE,
    });
    expect(result).toEqual({ purged: 2_012, batches: 3, retentionDays: 30, complete: true });
  });

  it('logs one summary per batch, not one line per message', async () => {
    const { retention, logger } = setup(30, [RETENTION_BATCH_SIZE, 5]);

    await retention.run();

    expect(logger.info).toHaveBeenCalledTimes(3);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'email.retention.batch', batch: 1, purged: 1_000 }),
      expect.any(String),
    );
    expect(logger.info).toHaveBeenLastCalledWith(
      expect.objectContaining({ event: 'email.retention.done', purged: 1_005 }),
      expect.any(String),
    );
  });

  it('with 0 days purges every settled message up to now', async () => {
    const { retention, repository } = setup(0, [3]);

    await retention.run();

    expect(repository.purgeBatch).toHaveBeenCalledWith(
      expect.objectContaining({ createdBefore: NOW }),
    );
  });

  it('does nothing more when there is nothing to purge', async () => {
    const { retention, repository } = setup(30, []);

    expect(await retention.run()).toEqual({
      purged: 0,
      batches: 1,
      retentionDays: 30,
      complete: true,
    });
    expect(repository.purgeBatch).toHaveBeenCalledTimes(1);
  });

  it('stops after a bounded number of batches and leaves the rest for the next run', async () => {
    const full = Array.from({ length: MAX_BATCHES_PER_RUN + 5 }, () => RETENTION_BATCH_SIZE);
    const { retention, repository, logger } = setup(30, full);

    const result = await retention.run();

    expect(repository.purgeBatch).toHaveBeenCalledTimes(MAX_BATCHES_PER_RUN);
    expect(result.complete).toBe(false);
    expect(logger.warn).toHaveBeenCalled();
  });
});
