import { describe, expect, it, vi } from 'vitest';

import type { UserRecord } from '../../auth/user.repository';
import type { AuthContext } from '../../sessions/auth-context';
import type { ProfileRepository } from '../profile.repository';
import { createProfileService } from '../profile.service';

const auth = { userId: '11111111-1111-4111-8111-111111111111' } as AuthContext;

function setup() {
  const profiles = {
    updatePreferences: vi.fn(() => Promise.resolve({ id: auth.userId } as UserRecord)),
  } as unknown as ProfileRepository;
  const onAvailabilityChange = vi.fn(() => Promise.resolve());
  const onTimeZoneChange = vi.fn(() => Promise.resolve());
  const logger = { info: vi.fn() } as never;
  const service = createProfileService({
    profiles,
    logger,
    onAvailabilityChange,
    onTimeZoneChange,
  });
  return { service, onTimeZoneChange, onAvailabilityChange };
}

describe('ProfileService.updatePreferences (Phase 10 M5)', () => {
  it('re-syncs the digest schedulers when the time zone changes', async () => {
    const { service, onTimeZoneChange } = setup();

    await service.updatePreferences(auth, { timeZone: 'Europe/London' });

    expect(onTimeZoneChange).toHaveBeenCalledWith(auth.userId);
  });

  it('leaves the schedulers alone for other preferences', async () => {
    const { service, onTimeZoneChange, onAvailabilityChange } = setup();

    await service.updatePreferences(auth, { weekStart: 'SUNDAY' } as never);

    expect(onTimeZoneChange).not.toHaveBeenCalled();
    expect(onAvailabilityChange).toHaveBeenCalledWith(auth.userId);
  });
});
