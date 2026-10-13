import type { PushDeviceView } from '@scheduler/shared';
import { Badge, Button, Skeleton, toast } from '@scheduler/ui';

import { FormAlert } from '../../../components/form-field.tsx';
import { formErrorMessage } from '../../../lib/form-errors.ts';
import { fromIsoUtc } from '../../../lib/time.ts';
import { deviceLabel } from '../../../lib/user-agent.ts';
import { usePushDevices, useRemoveDevice, useSendTestPush } from '../api.ts';
import { usePushSubscription } from '../use-push-subscription.ts';
import type { PushStatus } from '../use-push-subscription.ts';

const NOTICES: Partial<Record<PushStatus, string>> = {
  unsupported:
    'This browser can’t show notifications from this site. You’ll still get booking emails.',
  unconfigured: 'Browser notifications aren’t set up on this server yet.',
  denied:
    'Notifications are blocked in this browser’s site settings. Allow them there, then reload this page.',
};

const DAY_MONTH = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

const lastNotified = (iso: string | null) =>
  iso === null ? 'Not notified yet' : `Last notified ${DAY_MONTH.format(fromIsoUtc(iso))}`;

const onError = (error: unknown) => toast.error(formErrorMessage(error));

function ThisBrowser({ push }: { push: ReturnType<typeof usePushSubscription> }) {
  const test = useSendTestPush();

  if (push.error) return <FormAlert message={formErrorMessage(push.error)} />;
  if (push.status === 'loading') {
    return <Skeleton className="h-10 w-64" aria-label="Checking browser notifications" />;
  }
  const notice = NOTICES[push.status];
  if (notice !== undefined) return <p className="text-sm text-muted-foreground">{notice}</p>;

  if (push.status === 'off') {
    return (
      <Button
        disabled={push.enable.isPending}
        onClick={() => {
          push.enable.mutate(undefined, { onError });
        }}
      >
        Enable browser notifications
      </Button>
    );
  }

  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">On for this browser</p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={test.isPending}
          onClick={() => {
            test.mutate(undefined, {
              onSuccess: () => toast.success('Test sent. It should appear in a few seconds.'),
              onError,
            });
          }}
        >
          Send test
        </Button>
        <Button
          variant="ghost"
          disabled={push.disable.isPending}
          onClick={() => {
            push.disable.mutate(undefined, { onError });
          }}
        >
          Turn off
        </Button>
      </div>
    </div>
  );
}

function DeviceRow({ device, current }: { device: PushDeviceView; current: boolean }) {
  const remove = useRemoveDevice();
  const label = deviceLabel(device.userAgent);
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="flex items-center gap-2 font-medium">
          {label}
          {current && <Badge variant="success">This browser</Badge>}
        </p>
        <p className="text-sm text-muted-foreground">{lastNotified(device.lastSuccessAt)}</p>
      </div>
      {/* This browser is turned off above (that also unsubscribes it here). */}
      {!current && (
        <Button
          variant="outline"
          size="sm"
          aria-label={`Remove ${label}`}
          disabled={remove.isPending}
          onClick={() => {
            remove.mutate(device.id, { onError });
          }}
        >
          Remove
        </Button>
      )}
    </li>
  );
}

function Devices({ currentEndpoint }: { currentEndpoint: string | null }) {
  const devices = usePushDevices();

  if (devices.isError) return <FormAlert message={formErrorMessage(devices.error)} />;
  if (devices.data === undefined)
    return <Skeleton className="h-16 w-full" aria-label="Loading devices" />;
  if (devices.data.length === 0) {
    return <p className="text-sm text-muted-foreground">No browsers get notifications yet.</p>;
  }
  return (
    <ul aria-label="Devices" className="divide-y">
      {devices.data.map((device) => (
        <DeviceRow key={device.id} device={device} current={device.endpoint === currentEndpoint} />
      ))}
    </ul>
  );
}

/**
 * Settings → Notifications → Browser notifications (Phase 10 M4): this browser's state
 * (unsupported / blocked / off / on), a test push, and every subscribed browser with remove.
 */
export function PushSettings() {
  const push = usePushSubscription();
  return (
    <section aria-labelledby="browser-notifications" className="space-y-4">
      <div>
        <h2 id="browser-notifications" className="text-xl font-semibold tracking-tight">
          Browser notifications
        </h2>
        <p className="text-sm text-muted-foreground">
          A notification within seconds when someone books, reschedules or cancels.
        </p>
      </div>
      <ThisBrowser push={push} />
      <div className="space-y-1">
        <h3 className="text-sm font-medium">Devices</h3>
        <Devices currentEndpoint={push.endpoint} />
      </div>
    </section>
  );
}
