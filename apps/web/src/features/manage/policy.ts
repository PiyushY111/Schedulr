import type { PolicyRule } from '@scheduler/shared';

/** Why an action is not offered, in the invitee's words. */
export const POLICY_REASONS: Record<PolicyRule, string> = {
  not_active: 'This booking is no longer active.',
  started: 'This meeting has already started.',
  notice: 'It is too close to the start time to change this online. Please contact the host.',
  max_reschedules: 'This booking cannot be rescheduled again. Please contact the host.',
};
