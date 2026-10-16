import type { PushSendPayload } from '@scheduler/jobs';
import { pushEnabledFor } from '@scheduler/shared';

/**
 * Phase 10 M4: booking changes → `push-send` jobs, only when the install has VAPID keys and the
 * owner kept push on for that kind (Settings → Notifications; no row = on).
 */
export function createPushSink(deps: {
  enabled: boolean;
  channelsOf: (userId: string) => Promise<unknown>;
  enqueue: (payload: PushSendPayload) => Promise<unknown>;
}) {
  return async (payload: PushSendPayload & { kind: 'created' | 'rescheduled' | 'cancelled' }) => {
    if (!deps.enabled) return;
    if (!pushEnabledFor(await deps.channelsOf(payload.userId), payload.kind)) return;
    await deps.enqueue(payload);
  };
}
