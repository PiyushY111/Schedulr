import { TRACKABLE_EMAIL_CATEGORIES } from '@scheduler/shared';
import type { NotificationPreferencesView, TrackableEmailCategory } from '@scheduler/shared';
import { Switch } from '@scheduler/ui';

import { usePreferenceChange } from './use-preference-change.ts';

const CATEGORY_LABELS: Record<TrackableEmailCategory, { row: string; hint: string; noun: string }> =
  {
    TRANSACTIONAL: {
      row: 'Booking emails',
      hint: 'Confirmations, changes and cancellations',
      noun: 'booking emails',
    },
    REMINDER: { row: 'Reminders', hint: 'Before and after a meeting', noun: 'reminders' },
    DIGEST: { row: 'Digests', hint: 'Your daily agenda and weekly summary', noun: 'digests' },
  };

/**
 * Settings → Notifications → Open and click tracking (Phase 10 M8, D6): off for every kind until
 * turned on. Applies to emails sent after the change; sign-in and alert emails are never tracked.
 */
export function EmailTracking({ preferences }: { preferences: NotificationPreferencesView }) {
  const change = usePreferenceChange(preferences);
  return (
    <section aria-labelledby="email-tracking" className="space-y-3">
      <div>
        <h2 id="email-tracking" className="text-xl font-semibold tracking-tight">
          Open and click tracking
        </h2>
        <p className="text-sm text-muted-foreground">
          See in the message log when an email was opened or a link in it was clicked. Counts are
          approximate: some mail apps and security scanners open emails before people do. Links to
          manage or cancel a booking are never tracked.
        </p>
      </div>
      <ul className="divide-y rounded-lg border">
        {TRACKABLE_EMAIL_CATEGORIES.map((category) => {
          const label = CATEGORY_LABELS[category];
          return (
            <li key={category} className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <p className="text-sm font-medium">{label.row}</p>
                <p className="text-xs text-muted-foreground">{label.hint}</p>
              </div>
              <Switch
                aria-label={`Track ${label.noun}`}
                checked={preferences.emailTracking[category]}
                onCheckedChange={(checked) => {
                  change({ emailTracking: { ...preferences.emailTracking, [category]: checked } });
                }}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
