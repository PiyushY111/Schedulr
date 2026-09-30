import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';

import { Alert, Button, Card, CardContent, CardHeader, CardTitle } from '@scheduler/ui';

import { useLinkToken } from '../../../features/auth/use-link-token.ts';
import { useConfirmEmailChange } from '../../../features/settings/api.ts';
import { formErrorMessage } from '../../../lib/form-errors.ts';

/** Target of the email-change link (sent to the new address). Needs the owner's session. */
export function ConfirmEmail() {
  const token = useLinkToken();
  const confirm = useConfirmEmailChange();
  const { mutate } = confirm;
  const sent = useRef(false);

  useEffect(() => {
    if (token === null || sent.current) return;
    sent.current = true;
    mutate(token);
  }, [token, mutate]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Confirm your new email</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {confirm.isSuccess ? (
          <p role="status">Your email is now {confirm.data.me.email}.</p>
        ) : token === null || confirm.isError ? (
          <Alert role="alert" variant="destructive">
            {token === null
              ? 'This link is invalid or has expired.'
              : formErrorMessage(confirm.error)}
          </Alert>
        ) : (
          <p role="status">Confirming…</p>
        )}
        <Button asChild variant="outline">
          <Link to="/app/settings/security">Back to security settings</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
