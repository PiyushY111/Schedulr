import { toDbInstant } from '@scheduler/scheduling';
import type { EventHosts, EventHostsUpdate } from '@scheduler/shared';

import type { Clock } from '../../../lib/clock';
import { fieldError, NotFoundError } from '../../../lib/errors';
import type { Logger } from '../../../lib/logger';
import type { AvatarUrlFn } from '../../auth/auth.mapper';
import type { AvailabilityInvalidator } from '../../availability/invalidation';

import type { HostRow, HostsRepository } from './hosts.repository';

export interface HostsServiceDeps {
  repository: HostsRepository;
  clock: Clock;
  avatarUrl: AvatarUrlFn;
  onAvailabilityChange: AvailabilityInvalidator;
  logger: Logger;
}

const notFound = () => new NotFoundError('Event type not found');

/** Phase 13 M2: who hosts an event (the event editor's Hosts tab). Owner only. */
export function createHostsService({
  repository,
  avatarUrl,
  onAvailabilityChange,
  logger,
  clock,
}: HostsServiceDeps) {
  const view = (row: HostRow) => ({
    userId: row.userId,
    name: row.name,
    email: row.email,
    avatarUrl: row.avatarPublicId === null ? null : avatarUrl(row.avatarPublicId, 0),
    role: row.role,
    active: row.active,
    priority: row.priority,
    weight: row.weight,
  });

  async function get(ownerId: string, eventTypeId: string): Promise<EventHosts> {
    const event = await repository.findEvent(ownerId, eventTypeId);
    if (event === null) throw notFound();
    return { kind: event.kind, hosts: (await repository.list(eventTypeId)).map(view) };
  }

  return {
    get,

    /** Phase 13 M3: round-robin fairness counts start over from now. */
    async resetFairness(ownerId: string, eventTypeId: string): Promise<void> {
      const reset = await repository.resetFairness(ownerId, eventTypeId, toDbInstant(clock.now()));
      if (!reset) throw notFound();
      logger.info(
        { event: 'event_type.fairness_reset', userId: ownerId, eventTypeId },
        'Fairness reset',
      );
    },

    async replace(
      ownerId: string,
      eventTypeId: string,
      { kind, hosts }: EventHostsUpdate,
    ): Promise<EventHosts> {
      const event = await repository.findEvent(ownerId, eventTypeId);
      if (event === null) throw notFound();
      if (event.kind === 'GROUP' && kind !== 'ONE_ON_ONE') {
        throw fieldError(['kind'], 'Turn off seats before adding hosts');
      }
      const members = await repository.teamMemberIds(ownerId);
      hosts.forEach((host, index) => {
        if (!members.has(host.userId)) {
          throw fieldError(['hosts', index, 'userId'], 'Only you and your co-hosts can host');
        }
      });
      const previous = await repository.list(eventTypeId);
      await repository.replace(eventTypeId, kind, hosts);
      // Slots change for the event; every host it touched sees different busy time later too.
      const touched = new Set([
        ownerId,
        ...previous.map((h) => h.userId),
        ...hosts.map((h) => h.userId),
      ]);
      for (const userId of touched) await onAvailabilityChange(userId);
      logger.info(
        { event: 'event_type.hosts_set', userId: ownerId, eventTypeId, kind, hosts: hosts.length },
        'Event hosts saved',
      );
      return get(ownerId, eventTypeId);
    },
  };
}

export type HostsService = ReturnType<typeof createHostsService>;
