-- Phase 11 M5: the poll's "voting closes tomorrow" reminder is sent once.
ALTER TABLE "polls" ADD COLUMN "reminded_at" TIMESTAMPTZ(3);

-- The reconcile job scans open polls by deadline.
CREATE INDEX "polls_open_deadline" ON "polls" ("deadline") WHERE "status" = 'OPEN';
