-- Phase 12 M2: approve / decline link tokens and the decisions in a booking's history. Enum values
-- only (PostgreSQL cannot use a new value in the transaction that added it).

ALTER TYPE "booking_token_purpose" ADD VALUE 'APPROVE';
ALTER TYPE "booking_token_purpose" ADD VALUE 'DECLINE';

ALTER TYPE "booking_event_type" ADD VALUE 'APPROVED';
ALTER TYPE "booking_event_type" ADD VALUE 'DECLINED';
ALTER TYPE "booking_event_type" ADD VALUE 'EXPIRED';
