import { ShieldCheck, X } from 'lucide-react';
import * as React from 'react';
import { Link } from 'react-router-dom';

import type { Me } from '@scheduler/shared';
import { Button } from '@scheduler/ui';

import { now } from '../../../lib/clock.ts';
import { shouldNudge } from '../nudge.ts';

const STORAGE_KEY = 'two-factor-nudge-dismissed-at';

function dismissedAt(): number {
  try {
    return Number(window.localStorage.getItem(STORAGE_KEY) ?? 0);
  } catch {
    // Storage may be blocked: then the nudge just shows again.
    return 0;
  }
}

/** F01: a dismissible dashboard prompt to turn on two-factor sign-in. */
export function TwoFactorNudge({ me }: { me: Me }) {
  const [visible, setVisible] = React.useState(() => shouldNudge(me, now(), dismissedAt()));
  if (!visible) return null;

  const dismiss = () => {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(now()));
    } catch {
      // Not remembered; hiding it for this visit is still what was asked.
    }
    setVisible(false);
  };

  return (
    <section
      aria-labelledby="two-factor-nudge-title"
      className="flex items-start gap-3 rounded-2xl border bg-card p-4 sm:items-center"
    >
      <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary sm:mt-0" />
      <div className="min-w-0 flex-1 space-y-1">
        <h2 id="two-factor-nudge-title" className="text-sm font-semibold">
          Protect your account with two-factor sign-in
        </h2>
        <p className="text-sm text-muted-foreground">
          A code from your phone stops anyone who learns your password.
        </p>
      </div>
      <Button asChild size="sm">
        <Link to="/app/settings/security">Turn it on</Link>
      </Button>
      <Button variant="ghost" size="icon" aria-label="Not now" onClick={dismiss}>
        <X aria-hidden="true" />
      </Button>
    </section>
  );
}
