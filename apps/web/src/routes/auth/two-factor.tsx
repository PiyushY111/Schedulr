import { ArrowRight } from 'lucide-react';
import * as React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { Button } from '@scheduler/ui';

import { FormAlert, TextField } from '../../components/form-field.tsx';
import { AuthCard } from '../../features/auth/components/auth-card.tsx';
import { useVerifyTwoFactor } from '../../features/two-factor/api.ts';
import { looksLikeCode, looksLikeRecoveryCode } from '../../features/two-factor/codes.ts';
import { CodeField } from '../../features/two-factor/components/code-field.tsx';
import { twoFactorErrorMessage } from '../../features/two-factor/messages.ts';
import { ApiError } from '../../lib/api-client.ts';
import { safeNext } from '../../lib/safe-next.ts';
import { useDocumentTitle } from '../../lib/use-document-title.ts';

type Method = 'code' | 'recovery';

/**
 * F01 `/auth/2fa`: the second step after the password or Google. The challenge lives in an
 * HttpOnly cookie for 5 minutes; when it is gone, the owner starts again at the login.
 */
export function TwoFactorChallenge() {
  useDocumentTitle('Two-factor sign-in');
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(search.get('next'));
  const verify = useVerifyTwoFactor();
  const [method, setMethod] = React.useState<Method>('code');
  const [value, setValue] = React.useState('');

  const switchTo = (to: Method) => {
    setMethod(to);
    setValue('');
    verify.reset();
  };

  const submit = (event: React.SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    verify.mutate(method === 'code' ? { code: value } : { recoveryCode: value }, {
      onSuccess: () => {
        void navigate(next, { replace: true });
      },
      onError: (error) => {
        if (error instanceof ApiError && error.code === 'TWO_FACTOR_CHALLENGE_EXPIRED') {
          const login = `/auth/login?notice=two_factor_expired&next=${encodeURIComponent(next)}`;
          void navigate(login, { replace: true });
        }
      },
    });
  };

  const ready = method === 'code' ? looksLikeCode(value) : looksLikeRecoveryCode(value);
  return (
    <AuthCard
      title="Two-factor sign-in"
      description={
        method === 'code'
          ? 'Enter the 6-digit code from your authenticator app.'
          : 'Enter one of the recovery codes you saved. Each works once.'
      }
    >
      <FormAlert message={verify.isError ? twoFactorErrorMessage(verify.error) : undefined} />
      <form noValidate onSubmit={submit} className="space-y-4">
        {method === 'code' ? (
          <CodeField id="two-factor-code" value={value} onChange={setValue} />
        ) : (
          <TextField
            id="recovery-code"
            label="Recovery code"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="abcd-efgh-23"
            maxLength={32}
            required
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
            }}
          />
        )}
        <Button type="submit" className="auth-submit" disabled={verify.isPending || !ready}>
          {verify.isPending ? 'Checking…' : 'Continue'}
          <ArrowRight aria-hidden="true" />
        </Button>
      </form>
      <Button
        type="button"
        variant="link"
        className="px-0"
        onClick={() => {
          switchTo(method === 'code' ? 'recovery' : 'code');
        }}
      >
        {method === 'code' ? 'Use a recovery code instead' : 'Use your authenticator app instead'}
      </Button>
    </AuthCard>
  );
}
