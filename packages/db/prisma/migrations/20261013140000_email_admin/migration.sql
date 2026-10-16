-- Phase 10 M6: message log actions.
-- "Send test" mail has its own category so delivery stats can leave it out.
ALTER TYPE "email_category" ADD VALUE IF NOT EXISTS 'TEST';
-- Removing a suppression is recorded on the timeline of the address's latest message.
ALTER TYPE "email_event_type" ADD VALUE IF NOT EXISTS 'SUPPRESSION_REMOVED';
