import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';

import type {
  BotCheck,
  LoginInput,
  Me,
  PublicBotCheck,
  SignupInput,
  TwoFactorPending,
} from '@scheduler/shared';

import { ApiError, apiClient } from '../../lib/api-client.ts';

export interface SetupStatus {
  /** Multi-user: false when the operator set SIGNUP_MODE=closed. */
  signupOpen: boolean;
  googleEnabled: boolean;
}

export const ME_KEY = ['me'] as const;

/** Multi-user: the sign-up form's bot check; null when bot protection is off. */
export const signupChallengeQueryOptions = queryOptions({
  queryKey: ['signup-challenge'],
  queryFn: async () =>
    (await apiClient.get<{ botCheck: PublicBotCheck | null }>('/auth/signup/challenge')).botCheck,
  // The form token carries its issue time: always start a visit with a fresh one.
  staleTime: 0,
  gcTime: 0,
});

/** The signed-in owner, or null when anonymous (401 is an answer here, not an error). */
export const meQueryOptions = queryOptions({
  queryKey: ME_KEY,
  queryFn: async (): Promise<Me | null> => {
    try {
      return (await apiClient.get<{ me: Me }>('/auth/me')).me;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    }
  },
});

export const setupStatusQueryOptions = queryOptions({
  queryKey: ['setup-status'],
  queryFn: () => apiClient.get<SetupStatus>('/auth/setup-status'),
  staleTime: 5 * 60_000,
});

/** F01: signed in, or (2FA on) the password was right and the code step comes next. */
export type SignInResponse = { me: Me } | TwoFactorPending;

export const needsTwoFactor = (response: SignInResponse): response is TwoFactorPending =>
  'next' in response;

/** Where the code step lives; it sends the owner on to `next` afterwards. */
export const twoFactorPath = (next: string) => `/auth/2fa?next=${encodeURIComponent(next)}`;

/** Mutations whose response is the new signed-in user (or, with 2FA on, the code step). */
function useSignInMutation<Input>(path: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: Input) => apiClient.post<SignInResponse>(path, input),
    onSuccess: (response) => {
      if (!needsTwoFactor(response)) queryClient.setQueryData(ME_KEY, response.me);
    },
  });
}

export const useLogin = () => useSignInMutation<LoginInput>('/auth/login');
export const useSignup = () => useSignInMutation<SignupInput & { bot?: BotCheck }>('/auth/signup');
export const useResetPassword = () =>
  useSignInMutation<{ token: string; password: string }>('/auth/password/reset');

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiClient.post<undefined>('/auth/logout'),
    // Only once the server confirms: a failed request leaves the session alive.
    onSuccess: () => {
      // Nothing from the owner's session may survive in the cache.
      queryClient.clear();
      queryClient.setQueryData(ME_KEY, null);
    },
  });
}

export function useVerifyEmail() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (token: string) => apiClient.post<{ me: Me }>('/auth/verify-email', { token }),
    // The link may be opened while signed out: refetch rather than trusting the response.
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ME_KEY }),
  });
}

export const useResendVerification = () =>
  useMutation({ mutationFn: () => apiClient.post<unknown>('/auth/verify-email/resend') });

export const useForgotPassword = () =>
  useMutation({
    mutationFn: (email: string) => apiClient.post<unknown>('/auth/password/forgot', { email }),
  });
