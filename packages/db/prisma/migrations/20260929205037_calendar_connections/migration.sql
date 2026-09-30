-- CreateEnum
CREATE TYPE "CalendarProvider" AS ENUM ('GOOGLE');

-- CreateEnum
CREATE TYPE "CalendarConnectionStatus" AS ENUM ('ACTIVE', 'NEEDS_RECONNECT');

-- CreateTable
CREATE TABLE "calendar_connections" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "provider" "CalendarProvider" NOT NULL,
    "provider_account_id" TEXT NOT NULL,
    "email" CITEXT NOT NULL,
    "encrypted_access_token" TEXT NOT NULL,
    "encrypted_refresh_token" TEXT NOT NULL,
    "access_token_expires_at" TIMESTAMPTZ(3) NOT NULL,
    "scopes" TEXT[],
    "status" "CalendarConnectionStatus" NOT NULL DEFAULT 'ACTIVE',
    "last_error" TEXT,
    "last_error_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "calendar_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendars" (
    "id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "external_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "time_zone" TEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "access_role" TEXT NOT NULL,
    "check_conflicts" BOOLEAN NOT NULL DEFAULT false,
    "is_destination" BOOLEAN NOT NULL DEFAULT false,
    "ignore_free" BOOLEAN NOT NULL DEFAULT true,
    "ignore_all_day" BOOLEAN NOT NULL DEFAULT false,
    "ignore_declined" BOOLEAN NOT NULL DEFAULT true,
    "last_synced_at" TIMESTAMPTZ(3),
    "last_full_sync_at" TIMESTAMPTZ(3),
    "sync_token" TEXT,
    "sync_error" TEXT,
    "watch_channel_id" UUID,
    "watch_resource_id" TEXT,
    "watch_token_hash" TEXT,
    "watch_expires_at" TIMESTAMPTZ(3),

    CONSTRAINT "calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "busy_blocks" (
    "id" UUID NOT NULL,
    "calendar_id" UUID NOT NULL,
    "external_event_id" TEXT NOT NULL,
    "start_utc" TIMESTAMPTZ(3) NOT NULL,
    "end_utc" TIMESTAMPTZ(3) NOT NULL,
    "transparency" TEXT NOT NULL,
    "is_all_day" BOOLEAN NOT NULL,
    "self_response" TEXT,
    "booking_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "busy_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_calendar_settings" (
    "user_id" UUID NOT NULL,
    "google_sends_invites" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "user_calendar_settings_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "calendar_connections_user_id_provider_provider_account_id_key" ON "calendar_connections"("user_id", "provider", "provider_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "calendars_watch_channel_id_key" ON "calendars"("watch_channel_id");

-- CreateIndex
CREATE INDEX "calendars_user_id_check_conflicts_idx" ON "calendars"("user_id", "check_conflicts");

-- CreateIndex
CREATE UNIQUE INDEX "calendars_connection_id_external_id_key" ON "calendars"("connection_id", "external_id");

-- CreateIndex
CREATE INDEX "busy_blocks_calendar_id_start_utc_idx" ON "busy_blocks"("calendar_id", "start_utc");

-- CreateIndex
CREATE UNIQUE INDEX "busy_blocks_calendar_id_external_event_id_key" ON "busy_blocks"("calendar_id", "external_event_id");

-- AddForeignKey
ALTER TABLE "calendar_connections" ADD CONSTRAINT "calendar_connections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calendars" ADD CONSTRAINT "calendars_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "calendar_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "busy_blocks" ADD CONSTRAINT "busy_blocks_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "calendars"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_calendar_settings" ADD CONSTRAINT "user_calendar_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
