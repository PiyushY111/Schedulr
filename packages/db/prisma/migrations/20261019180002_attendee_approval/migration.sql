-- Phase 12 M2: a group attendee's own request expiry (D1: approvals are per attendee).

ALTER TABLE "attendees" ADD COLUMN "approval_expires_at" TIMESTAMPTZ(3);

ALTER TABLE "attendees"
  ADD CONSTRAINT "attendees_pending_expires" CHECK ("status" <> 'PENDING' OR "approval_expires_at" IS NOT NULL);

CREATE INDEX "attendees_pending_expiry" ON "attendees" ("approval_expires_at") WHERE "status" = 'PENDING';
