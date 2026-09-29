-- CreateEnum
CREATE TYPE "event_kind" AS ENUM ('ONE_ON_ONE');

-- CreateEnum
CREATE TYPE "event_visibility" AS ENUM ('PUBLIC', 'SECRET');

-- CreateEnum
CREATE TYPE "window_type" AS ENUM ('ROLLING', 'RANGE', 'INDEFINITE');

-- CreateEnum
CREATE TYPE "time_zone_mode" AS ENUM ('INVITEE', 'FIXED');

-- CreateEnum
CREATE TYPE "override_source" AS ENUM ('MANUAL', 'HOLIDAY');

-- CreateTable
CREATE TABLE "event_types" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "slug" CITEXT NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" VARCHAR(5000),
    "durations" INTEGER[],
    "default_duration" INTEGER NOT NULL,
    "kind" "event_kind" NOT NULL DEFAULT 'ONE_ON_ONE',
    "visibility" "event_visibility" NOT NULL DEFAULT 'PUBLIC',
    "color" CHAR(7) NOT NULL DEFAULT '#2563eb',
    "locations" JSONB NOT NULL DEFAULT '[]',
    "position" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "deleted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "event_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_type_settings" (
    "event_type_id" UUID NOT NULL,
    "buffer_before_min" INTEGER NOT NULL DEFAULT 0,
    "buffer_after_min" INTEGER NOT NULL DEFAULT 0,
    "min_notice_min" INTEGER NOT NULL DEFAULT 240,
    "window_type" "window_type" NOT NULL DEFAULT 'ROLLING',
    "window_rolling_days" INTEGER DEFAULT 60,
    "window_business_days" BOOLEAN NOT NULL DEFAULT false,
    "window_start_date" DATE,
    "window_end_date" DATE,
    "slot_step_min" INTEGER,
    "daily_limit" INTEGER,
    "weekly_limit" INTEGER,
    "schedule_id" UUID,
    "allow_guests" BOOLEAN NOT NULL DEFAULT false,
    "max_guests" INTEGER NOT NULL DEFAULT 0,
    "redirect_url" VARCHAR(2048),
    "time_zone_mode" "time_zone_mode" NOT NULL DEFAULT 'INVITEE',
    "fixed_time_zone" TEXT,
    "reschedule_min_notice_min" INTEGER,
    "cancel_min_notice_min" INTEGER,
    "max_reschedules" INTEGER,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "event_type_settings_pkey" PRIMARY KEY ("event_type_id")
);

-- CreateTable
CREATE TABLE "schedules" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "time_zone" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "availability_rules" (
    "id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,

    CONSTRAINT "availability_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "date_overrides" (
    "id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "unavailable" BOOLEAN NOT NULL,
    "ranges" JSONB NOT NULL DEFAULT '[]',
    "source" "override_source" NOT NULL DEFAULT 'MANUAL',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "date_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "event_types_owner_id_position_idx" ON "event_types"("owner_id", "position");

-- CreateIndex
CREATE INDEX "event_type_settings_schedule_id_idx" ON "event_type_settings"("schedule_id");

-- CreateIndex
CREATE INDEX "schedules_owner_id_idx" ON "schedules"("owner_id");

-- CreateIndex
CREATE INDEX "availability_rules_schedule_id_weekday_idx" ON "availability_rules"("schedule_id", "weekday");

-- CreateIndex
CREATE UNIQUE INDEX "date_overrides_schedule_id_date_key" ON "date_overrides"("schedule_id", "date");

-- AddForeignKey
ALTER TABLE "event_types" ADD CONSTRAINT "event_types_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_type_settings" ADD CONSTRAINT "event_type_settings_event_type_id_fkey" FOREIGN KEY ("event_type_id") REFERENCES "event_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_type_settings" ADD CONSTRAINT "event_type_settings_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "availability_rules" ADD CONSTRAINT "availability_rules_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "date_overrides" ADD CONSTRAINT "date_overrides_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
