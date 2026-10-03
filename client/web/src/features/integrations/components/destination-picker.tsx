import type { IntegrationsView } from '@scheduler/shared';
import { Label, Switch } from '@scheduler/ui';

interface DestinationPickerProps {
  view: IntegrationsView;
  saving: boolean;
  onSelect: (calendarId: string) => void;
  onInvitesChange: (googleSendsInvites: boolean) => void;
}

/** Where new bookings are written: any calendar you can edit, across accounts. */
export function DestinationPicker({
  view,
  saving,
  onSelect,
  onInvitesChange,
}: DestinationPickerProps) {
  const options = view.connections.flatMap((connection) =>
    connection.calendars
      .filter((calendar) => calendar.writable)
      .map((calendar) => ({
        calendar,
        email: connection.email,
        broken: connection.status !== 'ACTIVE',
      })),
  );
  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-labelledby="destination-heading" className="space-y-2">
        <h2 id="destination-heading" className="font-semibold">
          Add new bookings to
        </h2>
        {options.length === 0 && (
          <p className="text-sm text-muted-foreground">None of your calendars can be edited.</p>
        )}
        {options.map(({ calendar, email, broken }) => (
          <label key={calendar.id} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="destination"
              aria-label={`${calendar.name} (${email})`}
              checked={view.destinationCalendarId === calendar.id}
              disabled={saving || broken}
              onChange={() => {
                onSelect(calendar.id);
              }}
            />
            <span aria-hidden="true">
              {calendar.name} <span className="text-muted-foreground">({email})</span>
            </span>
          </label>
        ))}
      </div>
      <div className="flex items-start gap-3">
        <Switch
          id="google-sends-invites"
          checked={view.settings.googleSendsInvites}
          onCheckedChange={onInvitesChange}
          aria-describedby="google-sends-invites-help"
        />
        <div className="space-y-1">
          <Label htmlFor="google-sends-invites">Let Google send invitations to attendees</Label>
          <p id="google-sends-invites-help" className="text-sm text-muted-foreground">
            Our own confirmation emails are always sent (they carry the reschedule and cancel
            links), so with this on attendees get two emails per booking.
          </p>
        </div>
      </div>
    </div>
  );
}
