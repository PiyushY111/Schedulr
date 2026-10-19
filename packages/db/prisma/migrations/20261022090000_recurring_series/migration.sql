-- Phase 13 M5: recurring bookings. A series is the same wall time weekly or every other week
-- (in the host schedule's zone, or the event's fixed zone); each date is a booking, booked
-- all-or-nothing. The series row keeps the rule, the .ics UID/SEQUENCE and the one Google event.

-- CreateEnum
CREATE TYPE "recurrence_freq" AS ENUM ('WEEKLY', 'BIWEEKLY');

-- CreateEnum
CREATE TYPE "series_status" AS ENUM ('ACTIVE', 'CANCELLED');

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "occurrence_index" INTEGER,
ADD COLUMN     "recurrence_id_utc" TIMESTAMPTZ(3),
ADD COLUMN     "series_id" UUID;

-- AlterTable
ALTER TABLE "event_type_settings" ADD COLUMN     "recurring_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "recurring_freqs" "recurrence_freq"[] DEFAULT ARRAY['WEEKLY']::"recurrence_freq"[],
ADD COLUMN     "recurring_max_count" INTEGER NOT NULL DEFAULT 6;

-- CreateTable
CREATE TABLE "recurring_series" (
    "id" UUID NOT NULL,
    "event_type_id" UUID NOT NULL,
    "organizer_id" UUID NOT NULL,
    "freq" "recurrence_freq" NOT NULL,
    "count" INTEGER NOT NULL,
    "rrule" VARCHAR(200) NOT NULL,
    "time_zone" TEXT NOT NULL,
    "start_local" VARCHAR(16) NOT NULL,
    "status" "series_status" NOT NULL DEFAULT 'ACTIVE',
    "until_utc" TIMESTAMPTZ(3),
    "ics_uid" TEXT NOT NULL,
    "ics_sequence" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "external_event_id" TEXT,
    "meeting_url" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "recurring_series_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "recurring_series_ics_uid_key" ON "recurring_series"("ics_uid");

-- CreateIndex
CREATE INDEX "recurring_series_organizer_id_idx" ON "recurring_series"("organizer_id");

-- CreateIndex
CREATE INDEX "recurring_series_event_type_id_idx" ON "recurring_series"("event_type_id");

-- CreateIndex
CREATE INDEX "bookings_series_id_idx" ON "bookings"("series_id");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_series_id_occurrence_index_key" ON "bookings"("series_id", "occurrence_index");

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "recurring_series"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_series" ADD CONSTRAINT "recurring_series_event_type_id_fkey" FOREIGN KEY ("event_type_id") REFERENCES "event_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_series" ADD CONSTRAINT "recurring_series_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Raw checks (Prisma cannot model them).
ALTER TABLE "recurring_series"
  ADD CONSTRAINT "recurring_series_count_range" CHECK ("count" BETWEEN 2 AND 24),
  ADD CONSTRAINT "recurring_series_ics_sequence" CHECK ("ics_sequence" >= 0 AND "version" >= 1);

-- A date of the rule has an index inside the series; a detached one keeps only its original start.
ALTER TABLE "bookings"
  ADD CONSTRAINT "bookings_series_occurrence" CHECK (
    ("occurrence_index" IS NULL OR ("series_id" IS NOT NULL AND "occurrence_index" BETWEEN 0 AND 23))
    AND ("recurrence_id_utc" IS NULL OR ("series_id" IS NOT NULL AND "occurrence_index" IS NULL))
  );

-- Mirrors the settings schema: 2 … 24 dates, one or two frequencies, never with seats or approval.
ALTER TABLE "event_type_settings"
  ALTER COLUMN "recurring_freqs" SET NOT NULL,
  ADD CONSTRAINT "event_type_settings_recurring_max_count" CHECK ("recurring_max_count" BETWEEN 2 AND 24),
  ADD CONSTRAINT "event_type_settings_recurring_freqs" CHECK (cardinality("recurring_freqs") BETWEEN 1 AND 2),
  ADD CONSTRAINT "event_type_settings_recurring_scope" CHECK (
    NOT "recurring_enabled" OR ("seat_limit" IS NULL AND NOT "requires_approval")
  );
