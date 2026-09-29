import { Button } from '@scheduler/ui';

import { env } from '../../../lib/env.ts';

export interface GoogleButtonProps {
  intent: 'login' | 'signup' | 'link';
  next?: string;
  label?: string;
}

/** A plain link: the API runs the whole OAuth flow and redirects back into the app. */
export function GoogleButton({ intent, next, label = 'Continue with Google' }: GoogleButtonProps) {
  const params = new URLSearchParams({ intent });
  if (next) params.set('next', next);
  if (intent === 'signup') params.set('tz', Intl.DateTimeFormat().resolvedOptions().timeZone);
  return (
    <Button asChild variant="outline" className="w-full">
      <a href={`${env.VITE_API_URL}/auth/google/start?${params.toString()}`}>{label}</a>
    </Button>
  );
}
