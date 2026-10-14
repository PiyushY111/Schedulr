import { describe, expect, it, vi } from 'vitest';

import { createRetireOneOffs } from '../retire-one-offs';

const NOW = Date.UTC(2026, 9, 14, 4, 45);

describe('retire-one-offs (Phase 11 M3)', () => {
  it('retires hidden events of dead, unused one-off links and logs the count', async () => {
    const repository = { retireUnused: vi.fn(() => Promise.resolve(3)) };
    const logger = { info: vi.fn() };
    const job = createRetireOneOffs({ repository, clock: { now: () => NOW }, logger });

    const result = await job.run();

    expect(repository.retireUnused).toHaveBeenCalledWith(NOW);
    expect(result).toEqual({ retired: 3 });
    expect(logger.info).toHaveBeenCalledWith({ retired: 3 }, expect.any(String));
  });
});
