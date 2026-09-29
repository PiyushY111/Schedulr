import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';

import { Alert, Button } from '@scheduler/ui';

import { useVerifyEmail } from '../../features/auth/api.ts';
import { AuthCard } from '../../features/auth/components/auth-card.tsx';
import { useLinkToken } from '../../features/auth/use-link-token.ts';
import { formErrorMessage } from '../../lib/form-errors.ts';

export function Verify() {
  const token = useLinkToken();
  const verify = useVerifyEmail();
  const { mutate } = verify;
  // StrictMode runs effects twice in development; the token must be sent exactly once.
  const sent = useRef(false);

  useEffect(() => {
    if (token === null || sent.current) return;
    sent.current = true;
    mutate(token);
  }, [token, mutate]);

  if (verify.isSuccess) {
    return (
      <AuthCard title="Email verified" description="Thanks, your email address is confirmed.">
        <Button asChild className="w-full">
          <Link to="/app">Continue to dashboard</Link>
        </Button>
      </AuthCard>
    );
  }

  const failed = token === null || verify.isError;
  return (
    <AuthCard title="Verify your email">
      {failed ? (
        <Alert role="alert" variant="destructive">
          {token === null ? 'This link is invalid or has expired.' : formErrorMessage(verify.error)}{' '}
          Sign in and use “Resend email” to get a new link.
        </Alert>
      ) : (
        <p role="status" className="text-center text-sm text-muted-foreground">
          Verifying…
        </p>
      )}
      {failed && (
        <Button asChild variant="outline" className="w-full">
          <Link to="/app">Go to the dashboard</Link>
        </Button>
      )}
    </AuthCard>
  );
}
