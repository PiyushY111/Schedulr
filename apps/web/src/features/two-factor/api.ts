import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type {
  Me,
  RecoveryCodes,
  TwoFactorSetup,
  TwoFactorStatus,
  TwoFactorVerifyInput,
} from '@scheduler/shared';

import { apiClient } from '../../lib/api-client.ts';
import { ME_KEY } from '../auth/api.ts';

const TWO_FACTOR_KEY = ['two-factor'] as const;

/** F01: is 2FA on, since when, and how many recovery codes are left. */
export const twoFactorStatusQueryOptions = queryOptions({
  queryKey: TWO_FACTOR_KEY,
  queryFn: () => apiClient.get<TwoFactorStatus>('/auth/2fa'),
});

/** Changes to 2FA return a fresh session (and `me`); the status card refetches. */
function useTwoFactorChange<Input, Output extends { me?: Me }>(
  send: (input: Input) => Promise<Output>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: async (data) => {
      if (data.me !== undefined) queryClient.setQueryData(ME_KEY, data.me);
      await queryClient.invalidateQueries({ queryKey: TWO_FACTOR_KEY });
    },
  });
}

/** A new secret and its QR code; nothing changes until a code confirms it. */
export const useTwoFactorSetup = () =>
  useMutation({ mutationFn: () => apiClient.post<TwoFactorSetup>('/auth/2fa/setup') });

export const useEnableTwoFactor = () =>
  useTwoFactorChange((code: string) =>
    apiClient.post<RecoveryCodes & { me: Me }>('/auth/2fa/enable', { code }),
  );

/** The old codes stop working; the session stays as it is. */
export function useRegenerateRecoveryCodes() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<RecoveryCodes>('/auth/2fa/recovery-codes'),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: TWO_FACTOR_KEY }),
  });
}

export const useDisableTwoFactor = () =>
  useTwoFactorChange(() => apiClient.delete<{ me: Me }>('/auth/2fa'));

/** The code step of a sign-in (the challenge cookie identifies it). */
export function useVerifyTwoFactor() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TwoFactorVerifyInput) =>
      apiClient.post<{ me: Me }>('/auth/2fa/verify', input),
    onSuccess: ({ me }) => {
      queryClient.setQueryData(ME_KEY, me);
    },
  });
}

/** "Confirm with your code" before a sensitive change (the re-auth dialog). */
export const stepUp = (code: string) => apiClient.post<{ me: Me }>('/auth/2fa/step-up', { code });
