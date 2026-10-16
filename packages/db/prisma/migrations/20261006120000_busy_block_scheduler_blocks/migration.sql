-- Phase 9 M7: time the owner blocked from the calendar (decision D3). The block is a Google event
-- on the destination calendar tagged `schedulerBlockId`; sync stores the id so the owner calendar
-- can list (and delete) blocks without asking Google.
ALTER TABLE "busy_blocks" ADD COLUMN "block_id" UUID;

-- A block is our own event, never a booking's.
ALTER TABLE "busy_blocks"
  ADD CONSTRAINT "busy_blocks_block_or_booking"
    CHECK ("block_id" IS NULL OR "booking_id" IS NULL);

