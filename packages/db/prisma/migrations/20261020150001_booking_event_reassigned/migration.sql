-- Phase 13 M3: history entry for a round-robin reassignment (own migration: new enum value).

ALTER TYPE "booking_event_type" ADD VALUE IF NOT EXISTS 'REASSIGNED';
