import type { EpochMs } from '@scheduler/scheduling';

/** Link tokens a new booking (or attendee) gets; APPROVE/DECLINE only for requests (M2). */
export interface NewTokenRow {
  purpose: 'MANAGE' | 'ICS' | 'APPROVE' | 'DECLINE';
  tokenHash: string;
  expiresAt: EpochMs;
}
