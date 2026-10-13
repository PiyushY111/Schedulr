import { vi } from 'vitest';
import type { Mock } from 'vitest';

import type { EmailStore, SuppressionRecord } from '../ports';

export type FakeStore = { [K in keyof EmailStore]: Mock<EmailStore[K]> };

/** An EmailStore whose methods are spies; tests override what they need. */
export function fakeStore(suppressions: SuppressionRecord[] = []): FakeStore {
  return {
    insertMessage: vi.fn<EmailStore['insertMessage']>(),
    findByDedupeKey: vi.fn<EmailStore['findByDedupeKey']>().mockResolvedValue(null),
    transition: vi.fn<EmailStore['transition']>().mockResolvedValue(true),
    appendEvent: vi.fn<EmailStore['appendEvent']>().mockResolvedValue(undefined),
    findSuppressions: vi.fn<EmailStore['findSuppressions']>().mockResolvedValue(suppressions),
    saveSuppression: vi.fn<EmailStore['saveSuppression']>().mockResolvedValue(undefined),
    deleteSuppression: vi.fn<EmailStore['deleteSuppression']>().mockResolvedValue(true),
    findDue: vi.fn<EmailStore['findDue']>().mockResolvedValue([]),
    findStuckSending: vi.fn<EmailStore['findStuckSending']>().mockResolvedValue([]),
    loadForDelivery: vi.fn<EmailStore['loadForDelivery']>().mockResolvedValue(null),
    postpone: vi.fn<EmailStore['postpone']>().mockResolvedValue(undefined),
    applyDeliveryProblem: vi.fn<EmailStore['applyDeliveryProblem']>().mockResolvedValue(true),
    countSoftBounces: vi.fn<EmailStore['countSoftBounces']>().mockResolvedValue(0),
    cancelPending: vi.fn<EmailStore['cancelPending']>().mockResolvedValue(0),
    findByMessageIdHeader: vi.fn<EmailStore['findByMessageIdHeader']>().mockResolvedValue(null),
    saveRawHeaders: vi.fn<EmailStore['saveRawHeaders']>().mockResolvedValue(undefined),
  };
}

export const fixedClock = (ms: number) => ({ now: () => ms });
