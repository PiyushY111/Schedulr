-- CreateEnum
CREATE TYPE "calendar_sync_status" AS ENUM ('OK', 'RESYNCING', 'ERROR');

-- CreateEnum
CREATE TYPE "needs_attention_reason" AS ENUM ('GOOGLE_EVENT_MOVED', 'GOOGLE_EVENT_DELETED', 'GOOGLE_EVENT_TIME_MISMATCH');

-- CreateEnum
CREATE TYPE "global_rule_type" AS ENUM ('MAX_MEETINGS_PER_DAY', 'MAX_MEETINGS_PER_WEEK', 'MAX_MEETING_HOURS_PER_DAY', 'MEETING_FREE_WEEKDAYS', 'FOCUS_BLOCK', 'MIN_GAP');

-- AlterEnum
ALTER TYPE "override_source" ADD VALUE 'QUICK_BLOCK';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "bookings_paused_at" TIMESTAMPTZ(3),
ADD COLUMN     "holiday_country" CHAR(2);

-- AlterTable
ALTER TABLE "date_overrides" ADD COLUMN     "holiday_key" TEXT;

-- AlterTable
ALTER TABLE "calendars" ADD COLUMN     "last_incremental_at" TIMESTAMPTZ(3),
ADD COLUMN     "last_message_number" BIGINT,
ADD COLUMN     "last_notification_at" TIMESTAMPTZ(3),
ADD COLUMN     "sync_status" "calendar_sync_status" NOT NULL DEFAULT 'OK';

-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "needs_attention" "needs_attention_reason",
ADD COLUMN     "needs_attention_at" TIMESTAMPTZ(3),
ADD COLUMN     "needs_attention_detail" JSONB;

-- CreateTable
CREATE TABLE "global_rules" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "type" "global_rule_type" NOT NULL,
    "config" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "position" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "global_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vacation_periods" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "message" VARCHAR(280),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vacation_periods_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "global_rules_owner_id_active_idx" ON "global_rules"("owner_id", "active");

-- CreateIndex
CREATE INDEX "vacation_periods_owner_id_start_date_end_date_idx" ON "vacation_periods"("owner_id", "start_date", "end_date");

-- CreateIndex
CREATE INDEX "calendars_watch_expires_at_idx" ON "calendars"("watch_expires_at");

-- CreateIndex
CREATE INDEX "bookings_host_id_needs_attention_idx" ON "bookings"("host_id", "needs_attention");

-- AddForeignKey
ALTER TABLE "global_rules" ADD CONSTRAINT "global_rules_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vacation_periods" ADD CONSTRAINT "vacation_periods_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

