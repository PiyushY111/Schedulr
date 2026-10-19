-- Phase 12 M2: a request waiting for the owner always says when it expires; a decided one when
-- and by whom. The sweep finds overdue requests by this partial index.

ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_pending_expires" CHECK ("status" <> 'PENDING' OR "approval_expires_at" IS NOT NULL),
  ADD CONSTRAINT "bookings_decided_shape" CHECK (("decided_at" IS NULL) = ("decided_by" IS NULL));

CREATE INDEX "bookings_pending_expiry" ON "bookings" ("approval_expires_at") WHERE "status" = 'PENDING';
