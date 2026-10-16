import { NOTIFICATION_KINDS } from '@scheduler/shared';
import type { NotificationKind, NotificationPreferencesView } from '@scheduler/shared';
import { Switch } from '@scheduler/ui';

import { usePreferenceChange } from './use-preference-change.ts';

const KIND_LABELS: Record<NotificationKind, { row: string; noun: string }> = {
  created: { row: 'New booking', noun: 'new bookings' },
  rescheduled: { row: 'Rescheduled', noun: 'rescheduled bookings' },
  cancelled: { row: 'Cancelled', noun: 'cancelled bookings' },
};

const CHANNELS = [
  { key: 'email', label: 'Email' },
  { key: 'push', label: 'Browser push' },
] as const;

/**
 * Settings → Notifications → Booking alerts (Phase 10 M5): per booking change, whether you get
 * an email and a browser push. Invitees always get their own emails.
 */
export function BookingAlerts({ preferences }: { preferences: NotificationPreferencesView }) {
  const change = usePreferenceChange(preferences);
  return (
    <section aria-labelledby="booking-alerts" className="space-y-3">
      <div>
        <h2 id="booking-alerts" className="text-xl font-semibold tracking-tight">
          Booking alerts
        </h2>
        <p className="text-sm text-muted-foreground">
          How you hear about bookings. Your invitees always get their own emails.
        </p>
      </div>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">
                When
              </th>
              {CHANNELS.map((channel) => (
                <th key={channel.key} scope="col" className="px-4 py-2 font-medium">
                  {channel.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {NOTIFICATION_KINDS.map((kind) => (
              <tr key={kind}>
                <th scope="row" className="px-4 py-3 text-left font-medium">
                  {KIND_LABELS[kind].row}
                </th>
                {CHANNELS.map((channel) => (
                  <td key={channel.key} className="px-4 py-3">
                    <Switch
                      aria-label={`${channel.label} for ${KIND_LABELS[kind].noun}`}
                      checked={preferences.channels[kind][channel.key]}
                      onCheckedChange={(checked) => {
                        change({
                          channels: {
                            ...preferences.channels,
                            [kind]: { ...preferences.channels[kind], [channel.key]: checked },
                          },
                        });
                      }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
