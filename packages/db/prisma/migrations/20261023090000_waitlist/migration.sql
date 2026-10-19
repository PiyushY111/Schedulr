-- Phase 13 M6: waitlists. People wait for a full time (or any time on a full day) of an event;
-- a freed time is offered to the first one waiting for 30 minutes, then to the next.

-- CreateEnum
CREATE TYPE "waitlist_target" AS ENUM ('SLOT', 'DAY');

-- CreateEnum
CREATE TYPE "waitlist_status" AS ENUM ('WAITING', 'OFFERED', 'CLAIMED', 'EXPIRED', 'LEFT');

-- AlterEnum
ALTER TYPE "hold_source" ADD VALUE 'WAITLIST';

-- AlterTable
ALTER TABLE "event_type_settings" ADD COLUMN     "waitlist_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "waitlist_max_entries" INTEGER NOT NULL DEFAULT 20;

-- CreateTable
CREATE TABLE "waitlist_entries" (
    "id" UUID NOT NULL,
    "event_type_id" UUID NOT NULL,
    "target_type" "waitlist_target" NOT NULL,
    "slot_start_utc" TIMESTAMPTZ(3),
    "day_local" VARCHAR(10),
    "target_key" VARCHAR(40) NOT NULL,
    "duration_min" INTEGER NOT NULL,
    "time_zone" TEXT NOT NULL,
    "email" CITEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "position" INTEGER NOT NULL,
    "status" "waitlist_status" NOT NULL DEFAULT 'WAITING',
    "leave_token_hash" TEXT NOT NULL,
    "claim_token_hash" TEXT,
    "offered_slot_utc" TIMESTAMPTZ(3),
    "offered_at" TIMESTAMPTZ(3),
    "offer_expires_at" TIMESTAMPTZ(3),
    "claimed_booking_id" UUID,
    "ended_by" TEXT,
    "ended_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "waitlist_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "waitlist_entries_leave_token_hash_key" ON "waitlist_entries"("leave_token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "waitlist_entries_claim_token_hash_key" ON "waitlist_entries"("claim_token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "waitlist_entries_claimed_booking_id_key" ON "waitlist_entries"("claimed_booking_id");

-- CreateIndex (positions are a strict order within a target: joins take max + 1 under a lock)
CREATE UNIQUE INDEX "waitlist_entries_event_type_id_target_key_position_key" ON "waitlist_entries"("event_type_id", "target_key", "position");

-- CreateIndex
CREATE INDEX "waitlist_entries_event_type_id_target_type_slot_start_utc_d_idx" ON "waitlist_entries"("event_type_id", "target_type", "slot_start_utc", "day_local", "status", "position");

-- CreateIndex
CREATE INDEX "waitlist_entries_status_offer_expires_at_idx" ON "waitlist_entries"("status", "offer_expires_at");

-- AddForeignKey
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_event_type_id_fkey" FOREIGN KEY ("event_type_id") REFERENCES "event_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Raw rules (Prisma cannot model them).
-- One active entry per person and target (the plan's partial unique).
CREATE UNIQUE INDEX "waitlist_entries_one_active_per_email"
  ON "waitlist_entries" ("event_type_id", "target_key", "email")
  WHERE "status" IN ('WAITING', 'OFFERED');

ALTER TABLE "waitlist_entries"
  ADD CONSTRAINT "waitlist_entries_target_shape" CHECK (
    ("target_type" = 'SLOT' AND "slot_start_utc" IS NOT NULL AND "day_local" IS NULL)
    OR ("target_type" = 'DAY' AND "day_local" ~ '^\d{4}-\d{2}-\d{2}$' AND "slot_start_utc" IS NULL)
  ),
  ADD CONSTRAINT "waitlist_entries_offer_shape" CHECK (
    "status" <> 'OFFERED'
    OR ("claim_token_hash" IS NOT NULL AND "offered_slot_utc" IS NOT NULL AND "offer_expires_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "waitlist_entries_position_positive" CHECK ("position" >= 1),
  ADD CONSTRAINT "waitlist_entries_duration_range" CHECK ("duration_min" BETWEEN 1 AND 1440);

ALTER TABLE "event_type_settings"
  ADD CONSTRAINT "event_type_settings_waitlist_max" CHECK ("waitlist_max_entries" BETWEEN 1 AND 100);
